using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205173000_AddDerivativePdfProvenance")]
public partial class AddDerivativePdfProvenance : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "SourceLineageJson",
            table: "DocumentDerivatives",
            type: "nvarchar(max)",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "TextLayerOutcome",
            table: "DocumentDerivatives",
            type: "nvarchar(40)",
            maxLength: 40,
            nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "SourceLineageJson", table: "DocumentDerivatives");
        migrationBuilder.DropColumn(name: "TextLayerOutcome", table: "DocumentDerivatives");
    }
}
