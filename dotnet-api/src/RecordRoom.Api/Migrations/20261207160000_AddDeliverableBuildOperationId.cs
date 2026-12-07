using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207160000_AddDeliverableBuildOperationId")]
public partial class AddDeliverableBuildOperationId : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "BuildOperationId",
            table: "DocumentDerivatives",
            type: "uniqueidentifier",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "BuildRequestHash",
            table: "DocumentDerivatives",
            type: "nvarchar(64)",
            maxLength: 64,
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "IX_DocumentDerivatives_Barcode_BuildOperationId",
            table: "DocumentDerivatives",
            columns: new[] { "Barcode", "BuildOperationId" },
            unique: true,
            filter: "[BuildOperationId] IS NOT NULL");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_DocumentDerivatives_Barcode_BuildOperationId",
            table: "DocumentDerivatives");

        migrationBuilder.DropColumn(
            name: "BuildOperationId",
            table: "DocumentDerivatives");

        migrationBuilder.DropColumn(
            name: "BuildRequestHash",
            table: "DocumentDerivatives");
    }
}
