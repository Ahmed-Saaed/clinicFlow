# Domain Services (`src/server/services/`)

This folder holds modular server-side domain services (appointments, reminders, materials, prices, approvals, and audit logging).

- Route Handlers in `src/app/api/` stay thin: they parse and validate inputs, check auth and tenant context, call a service here, and map results to HTTP responses.
- Services own business rules and Prisma transactions so they can be tested directly without running HTTP.
