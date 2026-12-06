# 645.live Web App (`pages/www`)

SvelteKit 웹 앱(Cloudflare Pages). 실행·검증 명령은 루트 `README.md`, 환경 변수는 `.env.example`이 기준입니다. 대시보드 빌드 설정은 `docs/operations/web-pages-deploy.md`에 있습니다.

## 프로덕션 마이그레이션

- 앱 런타임은 `DATABASE_URL`이 있으면 그것을, 없으면 `HYPERDRIVE`를 씁니다(`hooks.server.ts`). 프로덕션 Pages는 Hyperdrive를 쓰지만, 프로덕션 Drizzle 마이그레이션은 Hyperdrive가 아니라 direct origin Postgres `DATABASE_URL`로만 실행합니다.

```bash
DATABASE_URL='postgresql://user:pass@host:5432/db' \
DATABASE_SSL_MODE='verify-full' \
DATABASE_SSL_SERVERNAME='db.645.live' \
DATABASE_SSL_CA_CERT_PATH='/absolute/path/to/db-ca.crt' \
bun run www db:migrate:remote
```

- schema 변경이 있는 릴리스는 `db:migrate:remote` 성공을 먼저 확인한 뒤 Pages 배포를 확인합니다.
- `db:push`는 로컬 개발용입니다. 운영 기준은 `drizzle/*.sql` migration 적용입니다.
