# PG Manager

Multi-tenant PG and hostel management SaaS with a web app and a React Native app, for three roles: super admin, PG owner/staff and student.

| Folder | What it is | Built with |
| --- | --- | --- |
| `apps/api` | REST API and scheduled jobs | Hono, Drizzle, PostgreSQL |
| `apps/web` | Web app for all roles | React, Vite, TanStack Query |
| `apps/mobile` | Android and iOS app for all roles | Expo, React Native |
| `packages/shared` | Rules, validation and API client used by all three | TypeScript, Zod |

## Run it locally

You need Node 20 or newer. A local database is included, so there's nothing else to install.

```bash
npm install
```

```bash
npm run seed
```

```bash
npm run dev:api
```

Then, in a second terminal:

```bash
npm run dev:web
```

Open http://localhost:5173.

For the mobile app, run this in a third terminal and scan the QR code with Expo Go. Your phone must be on the same Wi-Fi as your computer.

```bash
npm run dev:mobile
```

### Demo logins

The password for all of them is `Demo@12345`.

| Role | Login |
| --- | --- |
| Super admin | `admin@pgmanager.test` |
| Owner with two PGs | `owner@pgmanager.test` |
| Staff | `9000000002` |
| Student | `9000000101` |
| Expired account, shows the lockout | `expired@pgmanager.test` |

No SMS is sent in development. OTP codes appear on screen and in the API log.

To start again with fresh data, stop the API, delete `apps/api/.data` and run the seed again.

## Tests

```bash
npm test
```

## AWS Deployment & DevOps

The application is deployed on AWS using a Docker-based architecture with automated CI/CD, managed PostgreSQL, monitoring and scheduled backups.

### Architecture

```text
                 Users
                   |
              HTTP :80
                   |
             AWS EC2 (Ubuntu)
                   |
              Docker Compose
                   |
          +--------+--------+
          |                 |
       Nginx             API
      (Web app)       (Hono API)
          |                 |
          +--------+--------+
                   |
             AWS RDS
             PostgreSQL
             (Private)
                   |
             S3 Backups
          (Private Bucket)
```

### AWS Infrastructure

| Service | Implementation |
|---|---|
| Amazon EC2 | Ubuntu application server |
| Amazon VPC | Custom VPC with public and private subnets |
| Security Groups | Restricted SSH, HTTP and database access |
| Amazon RDS | Managed PostgreSQL 16 |
| Amazon S3 | Database and uploaded-file backups |
| IAM | EC2 instance role for AWS service access |
| AWS Systems Manager | Remote server management and deployment commands |
| Amazon CloudWatch | EC2 CPU and status-check monitoring |
| Amazon SNS | Email notifications for infrastructure alarms |

### Containerization

- Multi-stage Dockerfile for API and web builds.
- Docker Compose manages application containers.
- Nginx serves the production web build and forwards API requests.
- Containers use restart policies for automatic restart.

### CI/CD Pipeline

GitHub Actions automates testing, building and deployment.

Pipeline stages:

1. Checkout application source code.
2. Install dependencies using `npm ci`.
3. Execute automated tests.
4. Build API and web applications.
5. Trigger deployment on EC2 using AWS Systems Manager.
6. Pull the latest code from the main branch.
7. Rebuild and restart Docker containers.
8. Verify deployment using the API health endpoint.

The pipeline uses GitHub repository secrets for AWS credentials.

### Database and Backup Strategy

- Amazon RDS PostgreSQL is used as the production database.
- RDS is deployed privately within the VPC.
- Database connections use SSL certificate verification.
- A Bash script performs PostgreSQL database dumps using `pg_dump`.
- Uploaded application files are archived using TAR and GZIP.
- Backups are uploaded to a private S3 bucket using server-side encryption (AES-256).
- Cron schedules automated backups daily at 2:00 AM IST.
- Backup execution logs are stored on the EC2 server.
- Backup integrity and database restoration have been tested using a separate PostgreSQL database.

### Monitoring and Alerting

CloudWatch alarms monitor:

- EC2 CPU utilization exceeding 70%.
- EC2 instance status-check failures.

SNS delivers alarm notifications through email.

### Current Deployment Limitations

The current deployment is an infrastructure and application demonstration, not a public production launch.

- HTTPS and a custom domain are not configured yet.
- A production SMS/OTP provider is not configured.
- The current deployment uses HTTP.
- Production secrets and demo credentials must be reviewed before real users are onboarded.

### Future Improvements

- Configure a custom domain and HTTPS.
- Integrate an SMS provider with DLT-compliant OTP delivery.
- Move file uploads to Amazon S3.
- Introduce Terraform for infrastructure as code.
- Use Amazon ECR for container image management.
- Add an Application Load Balancer and Auto Scaling when required.
- Configure automated backup retention and recovery procedures.

## How the important rules work

- **Tenant isolation:** every query is scoped to the logged-in user's tenant, and staff are further limited to their assigned PGs. Student routes take the student from the session, never from the request. Another tenant's records return 404.
- **Subscriptions:** access is checked on every request, not only at login. When a subscription expires or is deactivated, the owner, staff and students are all locked out until the super admin renews or reactivates it.
- **UPI payments:** a student's UTR and screenshot are only a claim. `approvePayment` in `apps/api/src/services/billing.ts` is the single path that turns a claim into collected money, and it needs an owner or permitted staff member.
- **Duplicate invoices:** a partial unique index on student and month makes a second invoice for the same month impossible, even with concurrent requests.
- **Duplicate UTRs:** a UTR can back only one live payment per tenant. It can be resubmitted after a rejection.
- **Carried-forward balances:** old invoices stay open. A new invoice shows the earlier balance for information but doesn't add it to its total, so nothing is counted twice.
- **Advances and deposits:** both are kept apart from rent. An advance counts as rent only when applied to an invoice. Those transfers are left out of cash income.
- **Money:** stored as whole paise. Business dates use India time.
- **Identity numbers:** Aadhaar and ID numbers are AES-256-GCM encrypted, masked everywhere, left out of exports, and each full view is logged.

## Before going to production

These need your decisions or accounts, and aren't done yet:

1. **SMS provider (required).** Add MSG91, Twilio or similar in `apps/api/src/lib/sms.ts`. In India you also need DLT registration of the sender and templates. Students can't receive OTPs without it, so the API refuses to start in production until `SMS_PROVIDER` is set.
2. **PostgreSQL.** Set `DATABASE_URL`. Migrations run on startup. Local tests use PGlite, which is Postgres compiled to WebAssembly, so run the app once against your real server before launch.
3. **File storage.** Uploads go to `DATA_DIR` on local disk. That's fine for one server with a backed-up volume. To run several servers, swap in S3 or similar in `apps/api/src/routes/files.ts`.
4. **Secrets and hosting.** See `.env.example`. Use HTTPS, and keep `ENCRYPTION_KEY` backed up safely.
5. **Mobile release.** Set `EXPO_PUBLIC_API_URL` to your HTTPS API, replace the placeholder icons and `com.pgmanager.app` in `apps/mobile/app.json`, then build with EAS.
6. **Legal.** You'd be storing Aadhaar numbers and personal data, so get advice on the Aadhaar Act and the DPDP Act before collecting them for real.

### Build

```bash
npm run build:api
```

```bash
npm run build:web
```

Start the API with `npm start -w @pg/api`. Host `apps/web/dist` with `/api` proxied to the API, or build it with `VITE_API_URL` pointing at the API.
