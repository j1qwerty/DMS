using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207170000_AddCustodyReturnOperations")]
public partial class AddCustodyReturnOperations : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "CustodyReturnOperations",
            columns: table => new
            {
                ActorUserId = table.Column<int>(type: "int", nullable: false),
                IntakeId = table.Column<long>(type: "bigint", nullable: false),
                RequestId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                RequestFingerprint = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                ReturnEventId = table.Column<long>(type: "bigint", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CustodyReturnOperations", x => new { x.ActorUserId, x.IntakeId, x.RequestId });
                table.ForeignKey(
                    name: "FK_CustodyReturnOperations_CustodyEvents_IntakeId",
                    column: x => x.IntakeId,
                    principalTable: "CustodyEvents",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_CustodyReturnOperations_CustodyEvents_ReturnEventId",
                    column: x => x.ReturnEventId,
                    principalTable: "CustodyEvents",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(
            name: "IX_CustodyReturnOperations_ReturnEventId",
            table: "CustodyReturnOperations",
            column: "ReturnEventId",
            unique: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropTable(name: "CustodyReturnOperations");
}
