using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205190000_AddScanOcrTextSource")]
public partial class AddScanOcrTextSource : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "OcrTextSource",
            table: "FileScanPages",
            type: "nvarchar(24)",
            maxLength: 24,
            nullable: false,
            defaultValue: "legacy_unknown");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "OcrTextSource", table: "FileScanPages");
    }
}
