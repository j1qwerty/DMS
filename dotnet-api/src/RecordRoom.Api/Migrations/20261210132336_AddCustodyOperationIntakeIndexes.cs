using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RecordRoom.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddCustodyOperationIntakeIndexes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "IX_CustodyReturnOperations_IntakeId",
                table: "CustodyReturnOperations",
                column: "IntakeId");

            migrationBuilder.CreateIndex(
                name: "IX_CustodyReconcileOperations_IntakeId",
                table: "CustodyReconcileOperations",
                column: "IntakeId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_CustodyReturnOperations_IntakeId",
                table: "CustodyReturnOperations");

            migrationBuilder.DropIndex(
                name: "IX_CustodyReconcileOperations_IntakeId",
                table: "CustodyReconcileOperations");
        }
    }
}
