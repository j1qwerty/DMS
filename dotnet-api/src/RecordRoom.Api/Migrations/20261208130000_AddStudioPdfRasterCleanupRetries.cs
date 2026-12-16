using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261208130000_AddStudioPdfRasterCleanupRetries")]
public partial class AddStudioPdfRasterCleanupRetries : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "RasterCleanupPending",
            table: "StudioPdfImportJobs",
            type: "bit",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<int>(
            name: "RasterCleanupAttempts",
            table: "StudioPdfImportJobs",
            type: "int",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<DateTime>(
            name: "RasterCleanupNextAttemptAt",
            table: "StudioPdfImportJobs",
            type: "datetime2",
            nullable: true);

        migrationBuilder.AddColumn<DateTime>(
            name: "RasterCleanupLeaseUntil",
            table: "StudioPdfImportJobs",
            type: "datetime2",
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "IX_StudioPdfImportJobs_RasterCleanupPending_RasterCleanupNextAttemptAt",
            table: "StudioPdfImportJobs",
            columns: new[] { "RasterCleanupPending", "RasterCleanupNextAttemptAt" },
            filter: "[RasterCleanupPending] = 1");

        // Existing failed imports with a known page high-water are eligible for the
        // same bounded, reference-checked deterministic-key cleanup.
        migrationBuilder.Sql(
            "UPDATE [StudioPdfImportJobs] SET [RasterCleanupPending] = 1, " +
            "[RasterCleanupNextAttemptAt] = SYSUTCDATETIME() " +
            "WHERE [Status] = N'Failed' AND [TotalPages] > 0");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_StudioPdfImportJobs_RasterCleanupPending_RasterCleanupNextAttemptAt",
            table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "RasterCleanupPending", table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "RasterCleanupAttempts", table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "RasterCleanupNextAttemptAt", table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "RasterCleanupLeaseUntil", table: "StudioPdfImportJobs");
    }
}
