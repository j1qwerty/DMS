using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207110000_AddStudioPdfPageLineage")]
public partial class AddStudioPdfPageLineage : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "StudioPdfImportJobId",
            table: "FileScanPages",
            type: "uniqueidentifier",
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "IX_FileScanPages_StudioPdfImportJobId_PageIndex",
            table: "FileScanPages",
            columns: new[] { "StudioPdfImportJobId", "PageIndex" },
            unique: true,
            filter: "[StudioPdfImportJobId] IS NOT NULL AND [PageIndex] IS NOT NULL");

        migrationBuilder.AddForeignKey(
            name: "FK_FileScanPages_StudioPdfImportJobs_StudioPdfImportJobId",
            table: "FileScanPages",
            column: "StudioPdfImportJobId",
            principalTable: "StudioPdfImportJobs",
            principalColumn: "Id",
            onDelete: ReferentialAction.Restrict);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropForeignKey(
            name: "FK_FileScanPages_StudioPdfImportJobs_StudioPdfImportJobId",
            table: "FileScanPages");
        migrationBuilder.DropIndex(
            name: "IX_FileScanPages_StudioPdfImportJobId_PageIndex",
            table: "FileScanPages");
        migrationBuilder.DropColumn(name: "StudioPdfImportJobId", table: "FileScanPages");
    }
}
