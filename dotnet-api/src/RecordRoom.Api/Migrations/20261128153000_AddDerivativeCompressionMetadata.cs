using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261128153000_AddDerivativeCompressionMetadata")]
public partial class AddDerivativeCompressionMetadata : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "CompressedFrom",
            table: "DocumentDerivatives",
            type: "nvarchar(255)",
            maxLength: 255,
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "CompressionLevel",
            table: "DocumentDerivatives",
            type: "nvarchar(16)",
            maxLength: 16,
            nullable: true);

        migrationBuilder.AddColumn<int>(
            name: "SavedPercent",
            table: "DocumentDerivatives",
            type: "int",
            nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "CompressedFrom", table: "DocumentDerivatives");
        migrationBuilder.DropColumn(name: "CompressionLevel", table: "DocumentDerivatives");
        migrationBuilder.DropColumn(name: "SavedPercent", table: "DocumentDerivatives");
    }
}
