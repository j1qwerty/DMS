using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261208150000_AddStudioPdfReplacementStaging")]
public partial class AddStudioPdfReplacementStaging : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "Mode", table: "StudioPdfImportJobs", type: "nvarchar(16)", maxLength: 16,
            nullable: false, defaultValue: "Append");
        migrationBuilder.AddColumn<string>(
            name: "ExpectedWorkspaceRevision", table: "StudioPdfImportJobs", type: "nvarchar(64)",
            maxLength: 64, nullable: true);
        migrationBuilder.AddColumn<string>(
            name: "CapturedScanIdsJson", table: "StudioPdfImportJobs", type: "nvarchar(max)", nullable: true);
        migrationBuilder.AddColumn<int>(
            name: "RequestedByUserId", table: "StudioPdfImportJobs", type: "int", nullable: true);
        migrationBuilder.AddColumn<string>(
            name: "RequestedBy", table: "StudioPdfImportJobs", type: "nvarchar(128)", maxLength: 128,
            nullable: false, defaultValue: "");

        migrationBuilder.CreateTable(
            name: "StudioPdfImportStagedPages",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1"),
                JobId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                SourcePageIndex = table.Column<int>(type: "int", nullable: false),
                FileName = table.Column<string>(type: "nvarchar(260)", maxLength: 260, nullable: false),
                DocumentSize = table.Column<string>(type: "nvarchar(8)", maxLength: 8, nullable: false),
                Note = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: false),
                UploadedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                UploadedBy = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: false),
                StorageKey = table.Column<string>(type: "nvarchar(80)", maxLength: 80, nullable: false),
                ContentType = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: false),
                SizeBytes = table.Column<long>(type: "bigint", nullable: false),
                Sha256 = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                OcrText = table.Column<string>(type: "nvarchar(max)", nullable: true),
                OcrTextSource = table.Column<string>(type: "nvarchar(24)", maxLength: 24, nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_StudioPdfImportStagedPages", x => x.Id);
                table.ForeignKey(
                    name: "FK_StudioPdfImportStagedPages_StudioPdfImportJobs_JobId",
                    column: x => x.JobId,
                    principalTable: "StudioPdfImportJobs",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_StudioPdfImportStagedPages_JobId_SourcePageIndex",
            table: "StudioPdfImportStagedPages",
            columns: new[] { "JobId", "SourcePageIndex" }, unique: true);

        migrationBuilder.CreateTable(
            name: "StudioPdfImportBlobKeys",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1"),
                JobId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                SourcePageIndex = table.Column<int>(type: "int", nullable: false),
                StorageKey = table.Column<string>(type: "nvarchar(80)", maxLength: 80, nullable: false),
                CleanupAttempts = table.Column<int>(type: "int", nullable: false, defaultValue: 0),
                CleanupNextAttemptAt = table.Column<DateTime>(type: "datetime2", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_StudioPdfImportBlobKeys", x => x.Id);
                table.ForeignKey(
                    name: "FK_StudioPdfImportBlobKeys_StudioPdfImportJobs_JobId",
                    column: x => x.JobId,
                    principalTable: "StudioPdfImportJobs",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_StudioPdfImportBlobKeys_JobId_SourcePageIndex",
            table: "StudioPdfImportBlobKeys",
            columns: new[] { "JobId", "SourcePageIndex" }, unique: true);
        migrationBuilder.CreateIndex(
            name: "IX_StudioPdfImportBlobKeys_JobId_CleanupNextAttemptAt_Id",
            table: "StudioPdfImportBlobKeys",
            columns: new[] { "JobId", "CleanupNextAttemptAt", "Id" });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "StudioPdfImportBlobKeys");
        migrationBuilder.DropTable(name: "StudioPdfImportStagedPages");
        migrationBuilder.DropColumn(name: "Mode", table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "ExpectedWorkspaceRevision", table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "CapturedScanIdsJson", table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "RequestedByUserId", table: "StudioPdfImportJobs");
        migrationBuilder.DropColumn(name: "RequestedBy", table: "StudioPdfImportJobs");
    }
}
