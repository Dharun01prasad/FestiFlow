# infra

**Owner: lead.** The AWS SAM template (`template.yaml`), DynamoDB Local configuration and the local invoke events.

## Deploy to AWS

The stack holds Lambda (API), an HTTP API, two DynamoDB tables, a generated Secrets Manager proof secret, a private S3 bucket and a CloudFront distribution serving the web app plus `/api/*`.

```sh
npm ci && npm run build            # bundles apps/api/dist and apps/web/dist
cd infra
sam deploy --template-file template.yaml --stack-name festiflow --region ap-southeast-2 \
  --profile <your-profile> --resolve-s3 --capabilities CAPABILITY_IAM \
  --parameter-overrides Mode=aws EnableSimulation=1
```

Then upload the web app to the `WebBucketName` output. Hashed assets are cached for a year; `index.html`, the service worker and the manifest are not cached:

```sh
aws s3 sync ../apps/web/dist s3://<WebBucketName> --delete --exclude index.html --exclude sw.js --exclude manifest.webmanifest --cache-control "public,max-age=31536000,immutable"
aws s3 cp ../apps/web/dist/index.html s3://<WebBucketName>/index.html --cache-control no-cache
for f in sw.js manifest.webmanifest; do aws s3 cp ../apps/web/dist/$f s3://<WebBucketName>/$f --cache-control no-cache; done
aws cloudfront create-invalidation --distribution-id <DistributionId> --paths /index.html /
```

Open the `WebUrl` output. Architecture, costs and cleanup: [docs/aws.md](../docs/aws.md). Leave `ProofSecret` empty on AWS: the stack generates it and nobody has to see it. Set `EnableSimulation=0` to hide the Simulation button. Set up an AWS Budgets alert before deploying. To remove everything, empty the bucket and run `sam delete --stack-name festiflow`.

## Local AWS execution

`sam build && sam local invoke CompareFunction --event events/compare.json` with Docker running, or `npm run aws:local` from the repo root. No account is needed.

## API function locally (DynamoDB Local)

The API function needs `FESTIFLOW_PROOF_SECRET` (one stable server-only value, 32+ random characters) whenever it uses DynamoDB. Put it in a git-ignored env-vars file rather than on the command line:

```sh
node -e "const s=require('crypto').randomBytes(32).toString('base64url');require('fs').writeFileSync('infra/env.local.json',JSON.stringify({ApiFunction:{FESTIFLOW_PROOF_SECRET:s}}))"
sam build -t infra/template.yaml
sam local start-api --env-vars infra/env.local.json --parameter-overrides DynamoEndpoint=http://host.docker.internal:8000
```

`*.local.json` is in `.gitignore`.
