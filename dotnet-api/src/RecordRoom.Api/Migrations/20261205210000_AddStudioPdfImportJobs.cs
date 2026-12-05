using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205210000_AddStudioPdfImportJobs")]
public partial class AddStudioPdfImportJobs : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "StudioPdfImportJobs",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                RecordFileId = table.Column<int>(type: "int", nullable: false),
                DocumentId = table.Column<long>(type: "bigint", nullable: false),
                SourceVersion = table.Column<int>(type: "int", nullable: false),
                SourceSha256 = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                Status = table.Column<string>(type: "nvarchar(24)", maxLength: 24, nullable: false),
                Stage = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                RequestedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                StartedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                FinishedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                TotalPages = table.Column<int>(type: "int", nullable: true),
                PagesImported = table.Column<int>(type: "int", nullable: false),
                FailureCode = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_StudioPdfImportJobs", x => x.Id);
                table.ForeignKey(
                    name: "FK_StudioPdfImportJobs_Files_RecordFileId",
                    column: x => x.RecordFileId,
                    principalTable: "Files",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_StudioPdfImportJobs_RecordFileId_DocumentId_RequestedAt",
            table: "StudioPdfImportJobs",
            columns: new[] { "RecordFileId", "DocumentId", "RequestedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_StudioPdfImportJobs_RecordFileId_DocumentId",
            table: "StudioPdfImportJobs",
            columns: new[] { "RecordFileId", "DocumentId" },
            unique: true,
            filter: "[Status] IN ('Requested', 'Queued', 'Running')");
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropTable(name: "StudioPdfImportJobs");
}
