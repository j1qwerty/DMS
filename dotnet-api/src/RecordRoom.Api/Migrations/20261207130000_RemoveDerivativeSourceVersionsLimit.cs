using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207130000_RemoveDerivativeSourceVersionsLimit")]
public partial class RemoveDerivativeSourceVersionsLimit : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AlterColumn<string>(
            name: "SourceVersions",
            table: "DocumentDerivatives",
            type: "nvarchar(max)",
            nullable: false,
            oldClrType: typeof(string),
            oldType: "nvarchar(1000)",
            oldMaxLength: 1000);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            IF EXISTS (SELECT 1 FROM DocumentDerivatives WHERE LEN(SourceVersions) > 1000)
            BEGIN
                THROW 51000, 'Cannot restore the SourceVersions 1,000-character limit while longer lineage summaries exist.', 1;
            END;
            """);

        migrationBuilder.AlterColumn<string>(
            name: "SourceVersions",
            table: "DocumentDerivatives",
            type: "nvarchar(1000)",
            maxLength: 1000,
            nullable: false,
            oldClrType: typeof(string),
            oldType: "nvarchar(max)");
    }
}
