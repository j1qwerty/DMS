using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261209100000_AddAttachmentOcrPageProvenance")]
public partial class AddAttachmentOcrPageProvenance : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "OcrPageSourcesJson",
            table: "RecordFileDocuments",
            type: "nvarchar(max)",
            nullable: true);

        migrationBuilder.AddColumn<int>(
            name: "PagesPreservedLegacy",
            table: "DocumentOcrJobs",
            type: "int",
            nullable: false,
            defaultValue: 0);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "OcrPageSourcesJson", table: "RecordFileDocuments");
        migrationBuilder.DropColumn(name: "PagesPreservedLegacy", table: "DocumentOcrJobs");
    }
}
