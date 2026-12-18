# infra

**Owner: lead.** MVP1 adds the AWS SAM template (`template.yaml`), DynamoDB Local configuration and the local invoke events.

AWS proof is local: `sam build && sam local invoke CompareFunction --event events/compare.json` with Docker running. Nothing here deploys paid resources. Hosted deployment needs a separate, explicit spend approval.

Status: **not started** (foundation only).
