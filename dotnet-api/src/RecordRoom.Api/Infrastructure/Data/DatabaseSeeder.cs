using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;

namespace RecordRoom.Api.Infrastructure.Data;

/// <summary>
/// Seeds the same dataset the frontend ships, so switching the UI from the
/// local adapter to this API shows the same rooms, files and receipts.
/// Runs only when the registry table is empty.
/// </summary>
public static class DatabaseSeeder
{
    public const string DemoPassword = "Demo@12345";

    public sealed class BootstrapAdminOptions
    {
        public string? UserName { get; init; }
        public string? DisplayName { get; init; }
        public string? Password { get; init; }

        public bool CanBootstrap(bool noBusinessData, bool hasUsers, bool demoAuthEnabled) =>
            noBusinessData && !hasUsers && !demoAuthEnabled &&
            !string.IsNullOrWhiteSpace(UserName) && UserName.Trim().Length <= 100 &&
            !string.IsNullOrWhiteSpace(DisplayName) && DisplayName.Trim().Length <= 200 &&
            !string.IsNullOrWhiteSpace(Password) && Password.Length >= 12 &&
            !string.Equals(Password, DemoPassword, StringComparison.Ordinal);
    }

    public static async Task SeedAsync(
        AppDbContext db, ILogger logger, bool demoMode = false, bool demoAuthEnabled = false,
        BootstrapAdminOptions? bootstrapAdmin = null, CancellationToken ct = default)
    {
        var noBusinessData =
            !await db.Users.AnyAsync(ct) &&
            !await db.Files.AnyAsync(ct) &&
            !await db.Employees.AnyAsync(ct) &&
            !await db.Rooms.AnyAsync(ct) &&
            !await db.Sections.AnyAsync(ct) &&
            !await db.StorageUnits.AnyAsync(ct) &&
            !await db.Shelves.AnyAsync(ct) &&
            !await db.Areas.AnyAsync(ct) &&
            !await db.LayoutRevisions.AnyAsync(ct) &&
            !await db.Issues.AnyAsync(ct) &&
            !await db.IssueLines.AnyAsync(ct) &&
            !await db.Movements.AnyAsync(ct) &&
            !await db.Audit.AnyAsync(ct) &&
            !await db.LoginHistory.AnyAsync(ct) &&
            !await db.ScanPages.AnyAsync(ct) &&
            !await db.Maps.AnyAsync(ct) &&
            !await db.Derivatives.AnyAsync(ct) &&
            !await db.FileDocuments.AnyAsync(ct) &&
            !await db.DocumentOcrJobs.AnyAsync(ct) &&
            !await db.BulkJobs.AnyAsync(ct) &&
            !await db.BulkRows.AnyAsync(ct) &&
            !await db.BarcodeJobs.AnyAsync(ct) &&
            !await db.Inquiries.AnyAsync(ct) &&
            !await db.MediaLinks.AnyAsync(ct) &&
            !await db.CustodyEvents.AnyAsync(ct);

        // ---------------------------------------------------------------- switches
        // The feature groups seed independently of the demo dataset: a
        // deployment that has data but no rows yet should still get its Zila
        // Panchayat defaults (all four groups hidden) written once. Rows are
        // only added when absent, so an Admin's later choice is never undone.
        var known = RecordRoom.Api.Infrastructure.Features.FeatureFlags.KnownKeys;
        var existingFeatures = await db.FeatureSettings
            .Select(s => s.FeatureKey)
            .ToListAsync(ct);
        foreach (var key in known.Where(k => !existingFeatures.Contains(k)))
            db.FeatureSettings.Add(new FeatureSetting
            {
                FeatureKey = key,
                Enabled = false,
                UpdatedBy = "seed",
                UpdatedAt = DateTime.UtcNow,
            });
        if (known.Any(k => !existingFeatures.Contains(k)))
            await db.SaveChangesAsync(ct);

        var hasUsers = await db.Users.AnyAsync(ct);
        if (bootstrapAdmin?.CanBootstrap(noBusinessData, hasUsers, demoAuthEnabled) == true)
        {
            var (hash, salt) = PasswordHasher.Create(bootstrapAdmin.Password!);
            db.Users.Add(new AppUser
            {
                UserName = bootstrapAdmin.UserName!.Trim(),
                DisplayName = bootstrapAdmin.DisplayName!.Trim(),
                Role = Role.Admin,
                Active = true,
                PasswordHash = hash,
                PasswordSalt = salt,
            });
            await db.SaveChangesAsync(ct);
            logger.LogInformation("Provisioned the initial administrator from one-time environment configuration.");
        }

        // ------------------------------------------------------------- permissions
        // The capability matrix seeds the four v1 lists verbatim (behaviour-
        // preserving), and only while the table is empty, so a restart never
        // re-adds a grant an admin revoked.
        if (!await db.RolePermissions.AnyAsync(ct))
        {
            foreach (var role in (Role[])Enum.GetValues(typeof(Role)))
            foreach (var permission in AuthService.PermissionsForRole(role))
                db.RolePermissions.Add(new RolePermission
                {
                    Role = role.ToString(),
                    Permission = permission,
                    GrantedBy = "seed",
                    GrantedAt = DateTime.UtcNow,
                });
            var revisions = await db.RolePermissionRevisions.ToListAsync(ct);
            foreach (var revision in revisions)
                revision.Configured = true;
            await db.SaveChangesAsync(ct);
            logger.LogInformation("Seeded the role permission matrix from the v1 lists.");
        }
        else
        {
            // Admin is fixed and holds the full catalogue; ensure all catalogue permissions exist for Admin.
            var existingAdminPerms = await db.RolePermissions
                .Where(p => p.Role == Role.Admin.ToString())
                .Select(p => p.Permission)
                .ToListAsync(ct);
            var missingAdminPerms = PermissionService.Catalogue
                .Where(c => !existingAdminPerms.Contains(c, StringComparer.Ordinal))
                .ToList();
            if (missingAdminPerms.Count > 0)
            {
                foreach (var permission in missingAdminPerms)
                {
                    db.RolePermissions.Add(new RolePermission
                    {
                        Role = Role.Admin.ToString(),
                        Permission = permission,
                        GrantedBy = "seed",
                        GrantedAt = DateTime.UtcNow,
                    });
                }
                await db.SaveChangesAsync(ct);
            }

            // If studio.use is missing completely from the database (seeded before round 3/4), grant it by default to all four roles.
            if (!await db.RolePermissions.AnyAsync(p => p.Permission == "studio.use", ct))
            {
                foreach (var role in (Role[])Enum.GetValues(typeof(Role)))
                {
                    db.RolePermissions.Add(new RolePermission
                    {
                        Role = role.ToString(),
                        Permission = "studio.use",
                        GrantedBy = "seed",
                        GrantedAt = DateTime.UtcNow,
                    });
                }
                await db.SaveChangesAsync(ct);
            }
        }

        // The managed department list (round 3) starts as the vocabulary the
        // registry seed itself uses; admins add, rename and remove from the
        // Administration screen afterwards. Only while the table is empty, so
        // a restart never re-adds a department an admin deleted.
        if (!await db.Departments.AnyAsync(ct))
        {
            foreach (var (name, code) in new[]
            {
                ("Audit", "AUD"), ("COMMERCIAL", "COM"), ("Education", "EDU"),
                ("Engineering", "ENG"), ("Establishment", "EST"), ("HR", "HR"),
                ("PERSONNEL", "PER"), ("Revenue", "REV"),
            })
                db.Departments.Add(new Department { Name = name, Code = code });

            await db.SaveChangesAsync(ct);
            logger.LogInformation("Seeded the managed department list.");
        }

        if (await db.Files.AnyAsync(ct))
        {
            logger.LogInformation("Seed skipped: the registry already has rows.");
            return;
        }

        // ------------------------------------------------------------- no implicit bootstrap
        // A production deployment must provision its first administrator via
        // its controlled credential-issuance process. Never create accounts
        // with a shared password as a startup side effect.
        if (!demoMode)
        {
            if (!await db.Users.AnyAsync(ct))
                logger.LogWarning("Demo mode is off and no users exist. Provision the first administrator through the controlled account-issuance process.");
            return;
        }

        logger.LogInformation("Seeding database...");

        // ------------------------------------------------------------ identities
        foreach (var (code, prefix, name, father, gender, dept, desig, role) in new[]
        {
            ("EMP0001", "LK", "Ramesh Kumar", "Shri Ram Kumar", "Male", "Establishment", "Sectional Officer", Role.Operator),
            ("EMP0002", "LK", "Sneha Verma", "Shri Ramesh Verma", "Female", "Revenue", "Assistant Commissioner", Role.Supervisor),
            ("EMP0003", "LK", "Imran Sheikh", "Shri Salim Sheikh", "Male", "Audit", "Audit Inspector", Role.Employee),
            ("EMP0004", "LK", "Priya Nair", "Shri M. Nair", "Female", "Education", "Deputy Director", Role.Supervisor),
            ("EMP0005", "LK", "Anil Yadav", "Shri Dinesh Yadav", "Male", "HR", "Head of Section", Role.Supervisor),
            ("EMP0006", "LK", "Farida Begum", "Shri A. Begum", "Female", "Engineering", "Executive Engineer", Role.Admin),
            ("EMP0007", "LK", "Vikas Tiwari", "Shri R. Tiwari", "Male", "PERSONNEL", "Clerk", Role.Employee),
            ("EMP0008", "LK", "Neha Srivastava", "Shri A. Srivastava", "Female", "COMMERCIAL", "Accounts Assistant", Role.Employee),
        })
        {
            db.Employees.Add(new Employee
            {
                EmployeeCode = code,
                Prefix = prefix,
                Name = name,
                FatherName = father,
                Gender = gender,
                Department = dept,
                Designation = desig,
                Role = role,
                Email = $"{name.Split(' ')[0].ToLower()}@lko.drm.local",
                Mobile = $"9837{code[3..]}{(int.Parse(code[3..]) * 7 % 10000):D4}",
                Pan = "DEMO" + code[3..],
                Aadhaar = "XXXX-XXXX-" + code[3..],
                GradePay = "6600",
                PayScale = "12000-20000",
                Status = EmployeeStatus.Active,
            });
        }
        await db.SaveChangesAsync(ct);

        if (demoAuthEnabled)
        {
            foreach (var (userName, display, role, empCode, active) in new[]
            {
                ("admin", "Farida Begum", Role.Admin, "EMP0006", true),
                ("supervisor", "Sneha Verma", Role.Supervisor, "EMP0002", true),
                ("operator", "Ramesh Kumar", Role.Operator, "EMP0001", true),
                ("employee", "Imran Sheikh", Role.Employee, "EMP0003", true),
                ("deputy.ceo", "Anil Yadav", Role.Supervisor, "EMP0005", false),
            })
            {
                var (hash, salt) = PasswordHasher.Create(DemoPassword);
                db.Users.Add(new AppUser
                {
                    UserName = userName,
                    DisplayName = display,
                    Role = role,
                    EmployeeCode = empCode,
                    Active = active,
                    PasswordHash = hash,
                    PasswordSalt = salt,
                });
            }
        }
        else
            logger.LogInformation("Demo registry seeded without demo accounts because demo auth is disabled.");

        foreach (var (name, pincode, active) in new[]
        {
            ("AARI", "226001", true), ("AMBABAY", "226002", true), ("ATHODNA", "226003", true),
            ("BADORA", "226004", true), ("BAJNA", "226005", true), ("GOMTINAGAR", "226010", true),
            ("HASANGANJ", "226011", false),
        })
        {
            db.Areas.Add(new Area { Name = name, Pincode = pincode, Active = active });
        }
        await db.SaveChangesAsync(ct);

        // -------------------------------------------------------- location tree
        // Section count x 2 almirahs per section fixes the code range. These
        // ranges are chosen so every almirah referenced by the file seeds below
        // actually exists; otherwise a file would land with no shelf.
        var rooms = new[]
        {
            (Code: "RM-001", Name: "Record Room 01", Bldg: "BLD-001", Floor: "FL-01", Occ: 78, Cap: 92, Status: RoomStatus.Operational, Sections: new[] { "A", "B", "C" }, Start: 1),
            (Code: "RM-002", Name: "Record Room 02", Bldg: "BLD-001", Floor: "FL-01", Occ: 54, Cap: 64, Status: RoomStatus.Operational, Sections: new[] { "A", "B", "C", "D" }, Start: 9),
            (Code: "RM-003", Name: "Record Room 03", Bldg: "BLD-002", Floor: "FL-02", Occ: 91, Cap: 96, Status: RoomStatus.Maintenance, Sections: new[] { "A" }, Start: 17),
        };

        foreach (var r in rooms)
        {
            var room = new Room
            {
                Code = r.Code,
                Name = r.Name,
                Building = r.Bldg,
                Floor = r.Floor,
                Occupancy = r.Occ,
                Capacity = r.Cap,
                Status = r.Status,
            };
            db.Rooms.Add(room);
            await db.SaveChangesAsync(ct);

            var sectionIds = new List<int>();
            foreach (var name in r.Sections)
            {
                var section = new Section
                {
                    RoomId = room.Id,
                    Code = $"SEC-{name}",
                    Name = name,
                    Status = name == "C" ? StorageStatus.Inactive : StorageStatus.Active,
                };
                db.Sections.Add(section);
                await db.SaveChangesAsync(ct);
                sectionIds.Add(section.Id);
            }

            var unitIndex = r.Start;
            foreach (var sectionId in sectionIds)
            {
                for (var i = 0; i < 2; i++)
                {
                    var code = $"A-{unitIndex:000}";
                    var unit = new StorageUnit
                    {
                        RoomId = room.Id,
                        SectionId = sectionId,
                        Code = code,
                        Name = $"Almirah {unitIndex:000}",
                        Barcode = $"{r.Code.Replace("-", string.Empty)}{unitIndex:000}",
                        // A-010 stays non-active so the guards have a real target.
                        Status = code == "A-010" ? StorageStatus.Maintenance : StorageStatus.Active,
                        X = i == 0 ? 8 : 54,
                        Y = 10,
                        Width = i == 0 ? 18 : 22,
                        Height = 76,
                    };
                    db.StorageUnits.Add(unit);
                    await db.SaveChangesAsync(ct);

                    var statuses = new[]
                    {
                        StorageStatus.Active, StorageStatus.Active,
                        StorageStatus.Active, StorageStatus.Maintenance,
                    };
                    for (var s = 0; s < 4; s++)
                    {
                        db.Shelves.Add(new Shelf
                        {
                            StorageUnitId = unit.Id,
                            Barcode = $"{r.Code.Replace("-", string.Empty)}{code.Replace("-", string.Empty)}SH{s + 1:00}",
                            Code = $"{code}-S-{s + 1:00}",
                            Name = $"Shelf {s + 1}",
                            Status = statuses[s],
                            Capacity = 80,
                            PositionOrder = s,
                        });
                    }
                    await db.SaveChangesAsync(ct);
                    // Consecutive codes: two almirahs per section, so 1,2 then 3,4.
                    unitIndex++;
                }
            }
        }

        // ------------------------------------------------------------------ files
        var fileSeeds = new[]
        {
            ("RF-0000124587", "REV/2021/4587", "Land acquisition review for NH-2 alignment", "Revenue", 2021, FileKind.File, "A-005", 3, 67, "ATHODNA", RecordStatus.Available, 1500),
            ("RF-0000123144", "EST/2019/3144", "Establishment pension settlement case file", "Establishment", 2019, FileKind.File, "A-003", 2, 34, "GOMTINAGAR", RecordStatus.Issued, 1620),
            ("RF-0000177021", "REV/2023/7021", "Village road widening compensation", "Revenue", 2023, FileKind.File, "A-001", 1, 42, "BADORA", RecordStatus.Available, 900),
            ("RF-0000199103", "AUD/2024/9103", "Internal audit observations 2023-24", "Audit", 2024, FileKind.Report, "A-009", 2, 18, "AMBABAY", RecordStatus.UnderDigitization, 620),
            ("RF-0000111198", "EDU/2018/1198", "School grant utilization statement", "Education", 2018, FileKind.Letter, "A-010", 3, 51, "AARI", RecordStatus.Available, 1900),
            ("RF-0000142214", "HR/2022/2214", "Departmental recruitment panel 2022", "HR", 2022, FileKind.File, "A-010", 1, 73, "BAJNA", RecordStatus.Available, 1100),
            ("RF-0000204551", "ENG/2025/4551", "Bridge inspection drawings and estimates", "Engineering", 2025, FileKind.Drawing, "A-013", 3, 12, "GOMTINAGAR", RecordStatus.Available, 240),
            ("RF-0000204552", "ENG/2025/4552", "Culvert replacement sanctioned estimate", "Engineering", 2025, FileKind.Drawing, "A-013", 4, 27, "GOMTINAGAR", RecordStatus.Issued, 235),
            ("RF-0000204990", "COM/2025/4990", "Revenue collection ledger 2024-25", "COMMERCIAL", 2025, FileKind.Register, "A-014", 1, 88, "HASANGANJ", RecordStatus.Available, 200),
            ("RF-0000166002", "PER/2020/6002", "Personnel transfer orders 2020", "PERSONNEL", 2020, FileKind.File, "A-006", 2, 55, "AARI", RecordStatus.Available, 1700),
            ("RF-0000166019", "PER/2020/6019", "Superannuation roster corrections", "PERSONNEL", 2020, FileKind.Register, "A-006", 3, 63, "AARI", RecordStatus.Missing, 1680),
            ("RF-0000111880", "EDU/2018/1880", "District literacy campaign map set", "Education", 2018, FileKind.Map, "A-015", 4, 9, "ATHODNA", RecordStatus.Available, 2000),
            ("RF-0000111881", "EDU/2018/1881", "School infrastructure survey maps", "Education", 2018, FileKind.Map, "A-015", 1, 14, "ATHODNA", RecordStatus.UnderDigitization, 1995),
            ("RF-0000111999", "AUD/2019/1999", "Audit of revenue receipt accounts", "Audit", 2019, FileKind.Report, "A-011", 4, 77, "AMBABAY", RecordStatus.Archived, 2100),
        };

        var units = await db.StorageUnits.Include(u => u.Shelves).ToListAsync(ct);
        var areasByName = await db.Areas.ToDictionaryAsync(a => a.Name, ct);
        var unbound = new List<string>();

        foreach (var (barcode, number, subject, dept, year, kind, unitCode, shelfNo, pos, area, status, ageDays) in fileSeeds)
        {
            var unit = units.FirstOrDefault(u => u.Code == unitCode);
            if (unit is null)
            {
                // Loud on purpose: a silently dropped row looks like a successful
                // seed but leaves the file unreachable in the UI.
                unbound.Add($"{barcode}: almirah {unitCode} missing");
                continue;
            }

            var shelf = unit.Shelves.FirstOrDefault(s => s.Code == $"{unitCode}-S-{shelfNo:00}");
            if (shelf is null)
            {
                unbound.Add($"{barcode}: shelf {unitCode}-S-{shelfNo:00} missing");
                continue;
            }

            var created = DateTime.UtcNow.AddDays(-ageDays);
            db.Files.Add(new RecordFile
            {
                Barcode = barcode,
                FileNumber = number,
                Subject = subject,
                Department = dept,
                Year = year,
                FileKind = kind,
                Status = status,
                ShelfId = shelf.Id,
                RoomId = unit.RoomId,
                SectionId = unit.SectionId,
                AlmirahId = unit.Id,
                ShelfBarcode = shelf.Barcode,
                ApproxPosition = pos,
                Pincode = areasByName.TryGetValue(area, out var found) ? found.Pincode : string.Empty,
                Area = area,
                PropertyNo = "PROP-" + barcode[^4..],
                PropertyArea = "1.0 hectare",
                Dealer = "Seeded dealer",
                CodalLife = "25 years",
                CreatedAt = created,
                CreatedBy = "seed",
                UpdatedAt = created.AddDays(5),
                UpdatedBy = "seed",
                LastMovementAt = DateTime.UtcNow.AddDays(-5),
                Holder = status == RecordStatus.Issued ? "Seeded borrower" : null,
                Description = subject + " - seeded registry row.",
            });
            shelf.Occupied += 1;
        }

        await db.SaveChangesAsync(ct);

        if (unbound.Count > 0)
        {
            logger.LogWarning("Seed left {Count} file row(s) unbound: {Detail}",
                unbound.Count, string.Join("; ", unbound));
        }

        // -------------------------------------------------- file scans + receipts
        var files = await db.Files.ToListAsync(ct);

        // Scan pages seeded per file (no batches — file-centric digitization):
        // one fully approved file, one partially reviewed, one fully pending so
        // the review queue has work to show.
        var scanSeed = new[]
        {
            new[] { PageStatus.Approved, PageStatus.Approved },
            new[] { PageStatus.Approved, PageStatus.Rejected },
            new[] { PageStatus.PendingReview, PageStatus.PendingReview },
        };

        var targets = files.Where(f => f.Status == RecordStatus.UnderDigitization).ToList();
        while (targets.Count < scanSeed.Length)
        {
            var extra = files.FirstOrDefault(f => !targets.Contains(f));
            if (extra is null) break;
            targets.Add(extra);
        }

        for (var t = 0; t < targets.Count && t < scanSeed.Length; t++)
        {
            var target = targets[t];
            for (var p = 0; p < scanSeed[t].Length; p++)
            {
                var status = scanSeed[t][p];
                db.ScanPages.Add(new FileScanPage
                {
                    Barcode = target.Barcode,
                    FileName = $"{target.Barcode}-FILE-{p + 1}.pdf",
                    PageNo = p + 1,
                    Version = 1,
                    DocumentSize = target.DocumentSize,
                    Status = status,
                    Note = status == PageStatus.Rejected
                        ? "Skew beyond 5 degree tolerance"
                        : string.Empty,
                    UploadedAt = DateTime.UtcNow.AddDays(-3),
                    UploadedBy = "seed",
                    // Studio composition order follows the sheet order.
                    OrderIndex = p + 1,
                    // Sample OCR text on the first file's approved pages, so the
                    // registry search demonstrates the OCR-text path (§3.1) and
                    // the deliverable PDF builder has an invisible text layer to
                    // lay down. The extraction pipeline itself is POC-gated (§3.3).
                    OcrText = t == 0
                        ? $"Page {p + 1} of {target.Subject}. {target.Department} department, file {target.FileNumber}. " +
                          "Digitized under the Zila Panchayat record programme. कार्यालय जिला पंचायत अभिलेख कक्ष।"
                        : null,
                });
            }
        }
        await db.SaveChangesAsync(ct);

        foreach (var (receipt, name, code, dept, purpose, barcodes, daysAgo, dueInDays, status) in new[]
        {
            ("ISS-2026-0001", "Ramesh Kumar", "EMP0001", "Establishment", "Pension settlement verification", new[] { "RF-0000123144", "RF-0000142214" }, 4, 10, IssueStatus.Issued),
            ("ISS-2026-0002", "Farida Begum", "EMP0006", "Engineering", "Estimate compliance review", new[] { "RF-0000204552" }, 2, 5, IssueStatus.Issued),
            ("ISS-2026-0003", "Imran Sheikh", "EMP0003", "Audit", "Audit fieldwork sample", new[] { "RF-0000166019", "RF-0000111999", "RF-0000166002" }, 9, 1, IssueStatus.Overdue),
            ("ISS-2026-0004", "Priya Nair", "EMP0004", "Education", "Grant utilisation reconciliation", new[] { "RF-0000111198", "RF-0000111881" }, 26, -6, IssueStatus.PartiallyReturned),
        })
        {
            var issuedAt = DateTime.UtcNow.AddDays(-daysAgo);
            var issue = new IssueReceipt
            {
                ReceiptNumber = receipt,
                BorrowerIsEmployee = true,
                BorrowerName = name,
                BorrowerEmployeeCode = code,
                Department = dept,
                Purpose = purpose,
                IssuedAt = issuedAt,
                DueAt = DateTime.UtcNow.AddDays(dueInDays),
                Status = status,
                IssuedBy = "seed",
                CreatedAt = issuedAt,
            };
            db.Issues.Add(issue);
            await db.SaveChangesAsync(ct);

            for (var i = 0; i < barcodes.Length; i++)
            {
                var f = files.FirstOrDefault(x => x.Barcode == barcodes[i]);
                if (f is null) continue;
                db.IssueLines.Add(new IssueLine
                {
                    IssueReceiptId = issue.Id,
                    RecordFileId = f.Id,
                    Barcode = f.Barcode,
                    ReturnedAt = status == IssueStatus.PartiallyReturned && i == 0
                        ? DateTime.UtcNow.AddDays(-12)
                        : null,
                });
            }
        }
        await db.SaveChangesAsync(ct);

        foreach (var (bc, pageNo, version, status, size) in new[]
        {
            ("RF-0000111880", 1, 1, PageStatus.Approved, 2840),
            ("RF-0000111880", 2, 1, PageStatus.Approved, 3015),
            ("RF-0000111881", 1, 1, PageStatus.PendingReview, 2670),
            ("RF-0000124587", 1, 2, PageStatus.Approved, 3380),
        })
        {
            db.Maps.Add(new MapUpload
            {
                Barcode = bc,
                FileName = $"{bc}-MAP-{pageNo}.png",
                PageNo = pageNo,
                Version = version,
                Status = status,
                SizeKb = size,
                UploadedAt = DateTime.UtcNow.AddDays(-10),
                UploadedBy = "seed",
            });
        }

        db.Audit.Add(new AuditEntry
        {
            Action = AuditAction.Create,
            Entity = "RecordFile",
            EntityId = "seed",
            Actor = "system",
            Role = nameof(Role.Admin),
            At = DateTime.UtcNow.AddDays(-30),
            Ip = "127.0.0.1",
            Before = "-",
            After = "seed",
            Summary = "Database seeded with the demo dataset",
        });

        foreach (var f in files.Take(6))
        {
            db.Movements.Add(new MovementEvent
            {
                Kind = MovementKind.FileCreated,
                RecordFileId = f.Id,
                Barcode = f.Barcode,
                Subject = f.Subject,
                From = "-",
                To = f.LocationDisplay,
                Actor = "seed",
                At = f.CreatedAt,
                Detail = "Created during seed.",
            });
        }

        await db.SaveChangesAsync(ct);

        // Custody chain (§3.8): a reconciled intake and a signed-off return so
        // the register has both directions to show on a fresh database.
        db.CustodyEvents.Add(new CustodyEvent
        {
            Direction = CustodyDirection.In,
            BatchRef = "DIG-2026-04",
            Department = "Establishment",
            Vendor = "ScanServe",
            FileCount = 40,
            ReconciledCount = 39,
            RecordedBy = "seed",
            RecordedAt = DateTime.UtcNow.AddDays(-5),
            Remarks = "One file held back: cover page torn, sent for repair.",
        });
        db.CustodyEvents.Add(new CustodyEvent
        {
            Direction = CustodyDirection.Out,
            BatchRef = "DIG-2026-03",
            Department = "Engineering",
            Vendor = "ScanServe",
            FileCount = 22,
            RecordedBy = "seed",
            RecordedAt = DateTime.UtcNow.AddDays(-2),
            SignedOffBy = "Seed Supervisor",
            SignedOffAt = DateTime.UtcNow.AddDays(-1),
            Remarks = "Digital copies handed over with the physical files.",
        });
        await db.SaveChangesAsync(ct);

        // Ids are assigned now, so the display path can be built.
        await RefreshLocationDisplayAsync(db, ct);

        logger.LogInformation(
            "Seeded {Rooms} rooms, {Files} files, {Scans} scan pages, {Issues} receipts.",
            await db.Rooms.CountAsync(ct),
            await db.Files.CountAsync(ct),
            await db.ScanPages.CountAsync(ct),
            await db.Issues.CountAsync(ct));
    }

    /// <summary>
    /// Rebuilds the human-readable room / section / almirah / shelf path for
    /// every file. Stored rather than joined per row so list endpoints return a
    /// location string without a four-table join.
    /// </summary>
    public static async Task RefreshLocationDisplayAsync(AppDbContext db, CancellationToken ct = default)
    {
        var shelves = await db.Shelves
            .Include(s => s.StorageUnit!).ThenInclude(u => u.Section!)
            .ToListAsync(ct);
        var rooms = await db.Rooms.ToDictionaryAsync(r => r.Id, ct);

        var files = await db.Files.Where(f => f.ShelfId != null).ToListAsync(ct);
        foreach (var f in files)
        {
            var shelf = shelves.FirstOrDefault(s => s.Id == f.ShelfId);
            if (shelf?.StorageUnit is null) continue;
            var unit = shelf.StorageUnit;
            rooms.TryGetValue(unit.RoomId, out var room);
            f.LocationDisplay = string.Join(" / ",
                new[] { room?.Code, unit.Section?.Code, unit.Code, shelf.Code }
                    .Where(s => !string.IsNullOrWhiteSpace(s)));
        }

        await db.SaveChangesAsync(ct);
    }
}
