using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using CsvHelper;
using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Application.Services;

public interface IReportsService
{
    ReportDefinitionDto[] Definitions();
    ReportResultDto Build(string key);
    ReportScopeResult BuildScoped(string key);
    /// <summary>Serializes the explicitly bounded report result as CSV.</summary>
    string BuildCsv(string key, out int rowCount);
    string BuildCsv(string key, out int rowCount, out int totalRowCount);
    byte[] BuildCsvBytes(string key);
}

public sealed record ReportScopeResult(
    string Key,
    string Title,
    string[] Columns,
    object[][] Rows,
    DateTime GeneratedAt,
    int RowCount,
    int TotalRowCount,
    bool IsTruncated);

public sealed class ReportsService(AppDbContext db, IFeatureFlags flags) : IReportsService
{
    private static readonly Regex SpreadsheetFormulaPrefix = new(
        @"^[\s\p{Cc}\ufeff]*[=+\-@]",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly ReportDefinitionDto[] Defs =
    [
        new("issue-register", "Issue register",
            "Every receipt with its borrower, purpose, due date and open-file count.",
            ["Receipt", "Issued at", "Borrower", "Code", "Department", "Purpose", "Due", "Status", "Open files"],
            "Record.php issue list"),
        new("return-register", "Return register",
            "Receipts with at least one returned file, including the return timestamp.",
            ["Receipt", "Borrower", "Returned at", "Returned", "Open", "Status"],
            "Record.php returnfilelist"),
        new("movement-log", "Movement log",
            "Issue, return, relocation and digitization events in reverse chronology.",
            ["At", "Kind", "Barcode", "Subject", "From", "To", "Actor", "Detail"],
            "activity_log_tbl projection"),
        new("file-registry", "File registry",
            "Registry master data with shelf barcode, location and status.",
            ["Barcode", "Number", "Subject", "Department", "Year", "Status", "Shelf", "Shelf barcode", "Last movement"],
            "File.php file listing"),
        new("digitization-progress", "Digitization progress",
            "Per-file scan page counts with approval state per file.",
            ["FileNumber", "Barcode", "Department", "Year", "Pages", "Approved", "Rejected", "Pending", "FileStatus"],
            "User.php uploadservice report"),
        new("login-history", "Login history",
            "Web and mobile sign-in attempts with IP, client and outcome.",
            ["Login at", "Logout at", "User", "Role", "Channel", "IP", "Client", "Outcome", "Detail"],
            "User.php login_history export"),
        new("location-occupancy", "Location occupancy",
            "Shelf-level occupancy for capacity planning and re-shelving.",
            ["Room", "Section", "Almirah", "Shelf", "Barcode", "Status", "Occupied", "Capacity", "Free"],
            "Store.php shelf listing"),
        new("overdue-files", "Overdue files",
            "Open receipts past their due date, oldest due first.",
            ["Receipt", "Borrower", "Code", "Department", "Due", "Days late", "Open files", "Issued by"],
            "Employee_reports.php borrow_list"),
    ];

    public ReportDefinitionDto[] Definitions() =>
        flags.BarcodeEnabled ? Defs : Defs.Select(d => BarcodeColumns.Strip(d)).ToArray();

    /// <summary>
    /// With barcodes off, barcode columns (and the wording that mentions them) are left
    /// out of the definitions, the screen and the CSV. Pure, so it can be tested alone.
    /// </summary>
    public static class BarcodeColumns
    {
        public static bool IsBarcode(string column) =>
            column.Contains("barcode", StringComparison.OrdinalIgnoreCase);

        public static ReportDefinitionDto Strip(ReportDefinitionDto definition) => definition with
        {
            Columns = definition.Columns.Where(c => !IsBarcode(c)).ToArray(),
            Description = definition.Description.Replace(" with shelf barcode,", " with", StringComparison.OrdinalIgnoreCase),
        };

        public static (string[] Columns, object[][] Rows) Strip(string[] columns, object[][] rows)
        {
            var keep = columns.Select(c => !IsBarcode(c)).ToArray();
            return (
                columns.Where((_, i) => keep[i]).ToArray(),
                rows.Select(row => row.Where((_, i) => i >= keep.Length || keep[i]).ToArray()).ToArray());
        }
    }

    private static string Stamp(DateTime value) =>
        value.ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture);

    private static string CalendarDate(DateTime value) =>
        DateOnly.FromDateTime(value).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static object[][] Rows(string key, AppDbContext db) => key switch
    {
        "issue-register" => db.Issues.AsNoTracking()
            .OrderByDescending(i => i.IssuedAt).ThenByDescending(i => i.Id).Take(5000)
            .Select(i => new
            {
                i.ReceiptNumber, i.IssuedAt, i.BorrowerName, i.BorrowerEmployeeCode,
                i.Department, i.Purpose, i.DueAt, i.Status,
                OpenFiles = i.Lines.Count(l => l.ReturnedAt == null),
            }).ToList()
            .Select(i => new object[]
            {
                i.ReceiptNumber, Stamp(i.IssuedAt), i.BorrowerName, i.BorrowerEmployeeCode,
                i.Department, i.Purpose, CalendarDate(i.DueAt), i.Status.ToString(), i.OpenFiles,
            }).ToArray(),

        "return-register" => db.Issues.AsNoTracking()
            .Where(i => i.Lines.Any(l => l.ReturnedAt != null))
            .OrderByDescending(i => i.IssuedAt).ThenByDescending(i => i.Id).Take(5000)
            .Select(i => new
            {
                i.ReceiptNumber, i.BorrowerName, i.ReturnedAt, i.Status,
                ReturnedFiles = i.Lines.Count(l => l.ReturnedAt != null),
                OpenFiles = i.Lines.Count(l => l.ReturnedAt == null),
            }).ToList()
            .Select(i => new object[]
            {
                i.ReceiptNumber, i.BorrowerName,
                i.ReturnedAt.HasValue ? Stamp(i.ReturnedAt.Value) : "partial",
                i.ReturnedFiles, i.OpenFiles,
                i.Status.ToString(),
            }).ToArray(),

        "movement-log" => db.Movements.AsNoTracking()
            .OrderByDescending(m => m.At).ThenByDescending(m => m.Id).Take(5000)
            .Select(m => new { m.At, m.Kind, m.Barcode, m.Subject, m.From, m.To, m.Actor, m.Detail }).ToList()
            .Select(m => new object[]
            {
                Stamp(m.At), m.Kind.ToString(), m.Barcode, m.Subject, m.From, m.To, m.Actor, m.Detail,
            }).ToArray(),

        "file-registry" => db.Files.AsNoTracking()
            .OrderBy(f => f.Barcode).ThenBy(f => f.Id).Take(5000)
            .Select(f => new
            {
                f.Barcode, f.FileNumber, f.Subject, f.Department, f.Year, f.Status,
                ShelfCode = f.Shelf == null ? string.Empty : f.Shelf.Code,
                f.ShelfBarcode, f.LastMovementAt,
            }).ToList()
            .Select(f => new object[]
            {
                f.Barcode, f.FileNumber, f.Subject, f.Department, f.Year, f.Status.ToString(),
                f.ShelfCode, f.ShelfBarcode, Stamp(f.LastMovementAt),
            }).ToArray(),

        "digitization-progress" => db.Files.AsNoTracking()
            .Where(f => f.ScanPages.Any())
            .OrderBy(f => f.Barcode).ThenBy(f => f.Id).Take(5000)
            .Select(f => new
            {
                f.FileNumber, f.Barcode, f.Department, f.Year, f.Status,
                Pages = f.ScanPages.Count(),
                Approved = f.ScanPages.Count(p => p.Status == PageStatus.Approved || p.Status == PageStatus.Active),
                Rejected = f.ScanPages.Count(p => p.Status == PageStatus.Rejected),
                Pending = f.ScanPages.Count(p => p.Status == PageStatus.PendingReview),
            }).ToList()
            .Select(f => new object[]
            {
                f.FileNumber, f.Barcode, f.Department, f.Year,
                f.Pages, f.Approved, f.Rejected, f.Pending,
                Display.Record(f.Status),
            }).ToArray(),

        "login-history" => db.LoginHistory.AsNoTracking()
            .OrderByDescending(e => e.LoginAt).ThenByDescending(e => e.Id).Take(5000)
            .Select(e => new { e.LoginAt, e.LogoutAt, e.UserName, e.Role, e.Channel, e.Ip, e.UserAgent, e.Outcome, e.Detail }).ToList()
            .Select(e => new object[]
            {
                Stamp(e.LoginAt), e.LogoutAt.HasValue ? Stamp(e.LogoutAt.Value) : "-",
                e.UserName, e.Role, e.Channel, e.Ip, e.UserAgent, e.Outcome.ToString(), e.Detail,
            }).ToArray(),

        "location-occupancy" => db.Shelves.AsNoTracking()
            .OrderBy(s => s.Code).ThenBy(s => s.Id).Take(5000)
            .Select(s => new
            {
                Room = s.StorageUnit!.Section!.Room!.Code,
                Section = s.StorageUnit.Section.Name,
                Almirah = s.StorageUnit.Code,
                s.Code, s.Barcode, s.Status, s.Occupied, s.Capacity,
            }).ToList()
            .Select(s => new object[]
            {
                s.Room, s.Section, s.Almirah, s.Code, s.Barcode, s.Status.ToString(),
                s.Occupied, s.Capacity, Math.Max(0, s.Capacity - s.Occupied),
            }).ToArray(),

        "overdue-files" => db.Issues.AsNoTracking()
            .Where(i => i.Status == IssueStatus.Overdue)
            .OrderBy(i => i.DueAt).ThenBy(i => i.Id).Take(5000)
            .Select(i => new
            {
                i.ReceiptNumber, i.BorrowerName, i.BorrowerEmployeeCode, i.Department,
                i.DueAt, i.IssuedBy,
                OpenFiles = i.Lines.Count(l => l.ReturnedAt == null),
            }).ToList()
            .Select(i => new object[]
            {
                i.ReceiptNumber, i.BorrowerName, i.BorrowerEmployeeCode, i.Department,
                CalendarDate(i.DueAt),
                Math.Max(0, (int)(DateTime.UtcNow - i.DueAt).TotalDays),
                i.OpenFiles, i.IssuedBy,
            }).ToArray(),

        _ => [],
    };

    public ReportScopeResult BuildScoped(string key)
    {
        var definition = Defs.FirstOrDefault(d => d.Key == key)
            ?? throw new ArgumentException($"Unknown report '{key}'.", nameof(key));
        var rows = Rows(key, db);
        var columns = definition.Columns;
        if (!flags.BarcodeEnabled)
            (columns, rows) = BarcodeColumns.Strip(columns, rows);
        var totalRowCount = key switch
        {
            "movement-log" => db.Movements.Count(),
            "login-history" => db.LoginHistory.Count(),
            "file-registry" => db.Files.Count(),
            "digitization-progress" => db.Files.Count(file => file.ScanPages.Any()),
            "issue-register" => db.Issues.Count(),
            "return-register" => db.Issues.Count(issue => issue.Lines.Any(line => line.ReturnedAt != null)),
            "location-occupancy" => db.Shelves.Count(),
            "overdue-files" => db.Issues.Count(issue => issue.Status == IssueStatus.Overdue),
            _ => 0,
        };
        return new ReportScopeResult(definition.Key, definition.Title, columns, rows,
            DateTime.UtcNow, rows.Length, totalRowCount, rows.Length < totalRowCount);
    }

    public ReportResultDto Build(string key)
    {
        var result = BuildScoped(key);
        return new ReportResultDto(result.Key, result.Title, result.Columns, result.Rows,
            result.GeneratedAt, result.RowCount);
    }

    public string BuildCsv(string key, out int rowCount)
    {
        var csv = BuildCsv(key, out rowCount, out _);
        return csv;
    }

    public string BuildCsv(string key, out int rowCount, out int totalRowCount)
    {
        var result = BuildScoped(key);
        using var buffer = new MemoryStream();
        // RFC 4180 with a UTF-8 BOM so Excel keeps non-ASCII place names.
        using (var writer = new StreamWriter(buffer, new UTF8Encoding(true), leaveOpen: true))
        using (var csv = new CsvWriter(writer, CultureInfo.InvariantCulture))
        {
            foreach (var column in result.Columns) csv.WriteField(column);
            csv.NextRecord();
            foreach (var row in result.Rows)
            {
                foreach (var cell in row)
                    csv.WriteField(cell is string text ? NeutralizeFormula(text) : cell);
                csv.NextRecord();
            }
        }

        rowCount = result.RowCount;
        totalRowCount = result.TotalRowCount;
        return Encoding.UTF8.GetString(buffer.ToArray());
    }

    private static string NeutralizeFormula(string value) =>
        SpreadsheetFormulaPrefix.IsMatch(value) ? $"'{value}" : value;

    public byte[] BuildCsvBytes(string key) => Encoding.UTF8.GetBytes(BuildCsv(key, out _));
}
