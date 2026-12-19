# FestiFlow on AWS

One CloudFormation/SAM stack (`festiflow`, region ap-southeast-2) built from [infra/template.yaml](../infra/template.yaml). Deploy steps are in [infra/README.md](../infra/README.md).

## 1. Architecture

```
browser ──HTTPS──> CloudFront ──/*──────> S3 bucket (private, origin access control): the web app
                              └─/api/*──> API Gateway HTTP API ──> Lambda (Node 22, one bundled handler)
                                                                     ├─> DynamoDB festiflow-app   (accounts, events, pins, presence, simulation state)
                                                                     └─> DynamoDB festiflow-queue (queue engine)
Secrets Manager: pass-proof HMAC secret, generated at deploy time and resolved into the Lambda
```

- One HTTPS origin, so session cookies are first-party, `HttpOnly`, `Secure` and `SameSite=Lax`.
- CloudFront caches no API responses. A CloudFront Function serves `index.html` for app routes on the web behaviour only.
- No servers to run: everything scales to zero when nobody uses it.
- The Simulation keeps its state in DynamoDB and advances while a page is open (Lambda has no timer).

## 2. Services

| Service | Used for |
|---|---|
| CloudFront (+ CloudFront Functions) | HTTPS, web delivery, `/api` routing, SPA fallback |
| S3 | web app files; SAM's own artifact bucket for the Lambda zip |
| API Gateway (HTTP API) | HTTPS routes into Lambda |
| Lambda | the API (also a direct-invoke comparison function) |
| DynamoDB (on demand) | all data, with TTL for expiring items |
| Secrets Manager | one generated secret |
| CloudWatch Logs | Lambda logs |
| CloudFormation | the stack itself |
| AWS Budgets | a $10/month cost budget (`festiflow-10usd`) |

## 3. Estimated cost

The figures below are list prices, as of December 2026, for ap-southeast-2 at hackathon-demo traffic.

| Item | Idle month | Busy demo day |
|---|---|---|
| Secrets Manager (1 secret) | ~$0.40 | same |
| DynamoDB on demand | ~$0 (tiny storage) | a few cents per hour while the Simulation runs with a page open |
| API Gateway HTTP API | $0 | cents (~$1.30 per million requests) |
| Lambda | $0 (inside free allowance) | $0 |
| CloudFront, S3, CloudWatch Logs | $0 (inside free allowance) | $0 to cents |
| **Total** | **under $1** | **well under $10** |

Deploying itself costs nothing beyond a few S3 requests.

## 4. Free plan compatibility

All the services above are standard, usage-billed services available on the AWS Free plan. Charges are taken from the account's credits, so expect a few dollars at most. Nothing needs an account upgrade, a reservation or a commitment. The stack deployed successfully on the Free plan account.

On the Free plan, the account itself expires when the plan period ends or the credits run out, unless it is upgraded. Clean up before then if the demo is no longer needed.

## 5. Cleanup

The exact names come from the stack outputs (`aws cloudformation describe-stacks --stack-name festiflow`).

```sh
P="--profile festiflow --region ap-southeast-2"
aws s3 rm s3://<WebBucketName> --recursive $P      # the bucket must be empty first
sam delete --stack-name festiflow $P               # removes CloudFront, S3, Lambda, API, DynamoDB tables (data is lost), secret
aws logs delete-log-group --log-group-name /aws/lambda/<ApiFunction name> $P   # optional; logs are kept after the stack is deleted
```

- `sam delete` also offers to remove SAM's artifact bucket (`aws-sam-cli-managed-default`).
- Removing the CloudFront distribution takes about 15 minutes.
- Secrets Manager schedules the secret for deletion, with a recovery window of up to 30 days. It is not billed after deletion.
- The budget, which costs nothing, can be removed with `aws budgets delete-budget --budget-name festiflow-10usd --account-id <id>`.
