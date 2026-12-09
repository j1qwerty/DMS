using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261209090000_AddRolePermissionRevisions")]
public partial class AddRolePermissionRevisions : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "RolePermissionRevisions",
            columns: table => new
            {
                Role = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                Revision = table.Column<long>(type: "bigint", nullable: false),
                Configured = table.Column<bool>(type: "bit", nullable: false),
            },
            constraints: table => table.PrimaryKey("PK_RolePermissionRevisions", x => x.Role));

        // Preserve existing empty-role fallback semantics. Roles with at least
        // one stored grant were already authoritative under the old count rule.
        migrationBuilder.Sql("""
            INSERT INTO RolePermissionRevisions (Role, Revision, Configured)
            SELECT 'Admin', 0, CASE WHEN EXISTS (SELECT 1 FROM RolePermissions WHERE Role = 'Admin') THEN 1 ELSE 0 END
            UNION ALL
            SELECT 'Supervisor', 0, CASE WHEN EXISTS (SELECT 1 FROM RolePermissions WHERE Role = 'Supervisor') THEN 1 ELSE 0 END
            UNION ALL
            SELECT 'Operator', 0, CASE WHEN EXISTS (SELECT 1 FROM RolePermissions WHERE Role = 'Operator') THEN 1 ELSE 0 END
            UNION ALL
            SELECT 'Employee', 0, CASE WHEN EXISTS (SELECT 1 FROM RolePermissions WHERE Role = 'Employee') THEN 1 ELSE 0 END;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropTable(name: "RolePermissionRevisions");
}
