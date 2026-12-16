using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261208090000_AddCustodyReconcileOperations")]
public partial class AddCustodyReconcileOperations : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "CustodyReconcileOperations",
            columns: table => new
            {
                ActorUserId = table.Column<int>(type: "int", nullable: false),
                IntakeId = table.Column<long>(type: "bigint", nullable: false),
                RequestId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                RequestFingerprint = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                OutcomeJson = table.Column<string>(type: "nvarchar(4000)", maxLength: 4000, nullable: false),
                CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CustodyReconcileOperations", x => new { x.ActorUserId, x.IntakeId, x.RequestId });
                table.ForeignKey(
                    name: "FK_CustodyReconcileOperations_CustodyEvents_IntakeId",
                    column: x => x.IntakeId,
                    principalTable: "CustodyEvents",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Restrict);
            });
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropTable(name: "CustodyReconcileOperations");
}
