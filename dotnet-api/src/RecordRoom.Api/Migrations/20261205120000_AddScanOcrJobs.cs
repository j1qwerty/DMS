using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205120000_AddScanOcrJobs")]
public partial class AddScanOcrJobs : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "OcrRevision",
            table: "FileScanPages",
            type: "int",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.CreateTable(
            name: "ScanOcrJobs",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                ScanId = table.Column<long>(type: "bigint", nullable: false),
                SourceRevision = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                SourceVariant = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                SourceStorageKey = table.Column<string>(type: "nvarchar(80)", maxLength: 80, nullable: false),
                Engine = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                Languages = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                Model = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: false),
                ExpectedTextRevision = table.Column<int>(type: "int", nullable: false),
                Status = table.Column<string>(type: "nvarchar(24)", maxLength: 24, nullable: false),
                Stage = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                RequestedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                StartedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                FinishedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                TotalPages = table.Column<int>(type: "int", nullable: true),
                PagesCompleted = table.Column<int>(type: "int", nullable: false),
                SavedPages = table.Column<int>(type: "int", nullable: false),
                BlankPages = table.Column<int>(type: "int", nullable: false),
                FailedPages = table.Column<int>(type: "int", nullable: false),
                SkippedCorrections = table.Column<int>(type: "int", nullable: false),
                ResultRevision = table.Column<int>(type: "int", nullable: true),
                FailureCode = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ScanOcrJobs", x => x.Id);
                table.ForeignKey(
                    name: "FK_ScanOcrJobs_FileScanPages_ScanId",
                    column: x => x.ScanId,
                    principalTable: "FileScanPages",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_ScanOcrJobs_ScanId_RequestedAt",
            table: "ScanOcrJobs",
            columns: new[] { "ScanId", "RequestedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_ScanOcrJobs_ScanId_SourceRevision_SourceVariant",
            table: "ScanOcrJobs",
            columns: new[] { "ScanId", "SourceRevision", "SourceVariant" },
            unique: true,
            filter: "[Status] IN ('Queued', 'Running')");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "ScanOcrJobs");
        migrationBuilder.DropColumn(name: "OcrRevision", table: "FileScanPages");
    }
}
