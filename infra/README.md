# infra

**Owner: lead.** MVP1 adds the AWS SAM template (`template.yaml`), DynamoDB Local configuration and the local invoke events.

AWS proof is local: `sam build && sam local invoke CompareFunction --event events/compare.json` with Docker running. Nothing here deploys paid resources. Hosted deployment needs a separate, explicit spend approval.

Status: **not started** (foundation only).

## API function locally (DynamoDB Local)

The API function needs `FESTIFLOW_PROOF_SECRET` (one stable server-only value, 32+ random characters) whenever it uses DynamoDB. Put it in a git-ignored env-vars file rather than on the command line:

```sh
node -e "const s=require('crypto').randomBytes(32).toString('base64url');require('fs').writeFileSync('infra/env.local.json',JSON.stringify({ApiFunction:{FESTIFLOW_PROOF_SECRET:s}}))"
sam build -t infra/template.yaml
sam local start-api --env-vars infra/env.local.json --parameter-overrides DynamoEndpoint=http://host.docker.internal:8000
```

`*.local.json` is in `.gitignore`.
