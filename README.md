# wallabag Serverless Bot

![Tests](https://github.com/wallabag/serverless-bot/workflows/Tests/badge.svg)

This serverless project does some stuff to help the wallabag team. It:

- validates PRs sent to site-config repository: [fivefilters](https://github.com/fivefilters/ftr-site-config) & [graby](https://github.com/j0k3r/graby-site-config)
- automatically labels, approves and enables auto-merge for PRs created by Weblate

![image](https://user-images.githubusercontent.com/62333/50344781-c0a13100-052c-11e9-9f6b-3a7cb4393262.png)

## Use Cases

Available lambdas:

- **extension**: It validates each file in the diff has a `.txt` extension.
- **weblate**: It adds the `Translations` label, approves the current commit and enables GitHub auto-merge for PRs created by Weblate.
- **siteconfig-email**: It handles a email requesting a siteconfig, create a GitHub issue and reply with that issue.

## Prerequisites

- Node.js 24
- OSS Serverless (`npm install -g osls`)
- An AWS account
- Defined [provider credentials](https://serverless.com/framework/docs/providers/aws/guide/credentials/)

## Setup

### Deploy the code

- Get a [new personal access token](https://github.com/settings/tokens/new) on GitHub
- Store the tokens in [AWS Parameter Store](https://eu-west-1.console.aws.amazon.com/systems-manager/parameters/create?region=eu-west-1) as `SecureString` parameters: `PERSO_GITHUB_TOKEN` for **extension**, and `WALLABAG_GITHUB_TOKEN` for **weblate** and **siteconfig-email**.
- Create a random webhook secret and store it as a `SecureString` named `WALLABAG_GITHUB_WEBHOOK_SECRET`. It is required by **weblate** to verify GitHub webhook signatures.
- Deploy the service using: `serverless deploy`
- Enable the rule: `aws ses set-active-receipt-rule-set --rule-set-name wallabag-siteconfig-ruleset`

By default

- it'll use the AWS profile `default`, but you can use your own using (be sure it's defined in your `~/.aws/credentials`): `serverless deploy --aws-profile myprofile`
- it'll be deployed to the AWS region `eu-west-1` but you can change it using: `serverless deploy --region us-east-1`

### Setup GitHub webhook

Configure the webhook in [the GitHub repository settings](https://developer.github.com/webhooks/creating/#setting-up-a-webhook).

- In the Payload URL, enter the URL you received after deploying. It would be something like `https://<your_url>.amazonaws.com/dev/webhook/...`.
- Choose the "application/json" in Content type.
- In the types of events to trigger the webhook, select "Let me select individual events", then select at least `Pull Requests`.

### Weblate automation

For each target repository:

- Give the account behind `WALLABAG_GITHUB_TOKEN` write access. For a fine-grained token, grant **Pull requests: Read and write** and **Contents: Read and write**. The account must not be `weblate`: GitHub does not allow authors to approve their own PRs.
- In **Settings → General → Pull Requests**, enable **Allow auto-merge** and **Allow merge commits**. The bot uses the `MERGE` method, not squash or rebase.
- Configure branch protection/rulesets with the required reviews and CI checks. Auto-merge waits for these requirements; the bot does not bypass them or force a merge. GitHub only accepts enabling auto-merge when the PR has outstanding merge requirements.
- Set the webhook's **Secret** to the value stored in `WALLABAG_GITHUB_WEBHOOK_SECRET`. Requests without a valid `X-Hub-Signature-256` signature are rejected.

The bot handles `opened`, `reopened`, `synchronize` and `ready_for_review` events only when both the PR author and the event sender are `weblate`. Manually adding the `Translations` label does not trigger approval or auto-merge. Draft PRs are only labeled; closed PRs and other actions are ignored.

CloudWatch logs include the repository, PR number, action, author, sender and head commit. They explain every skipped event and show the start and result of labeling, approval and auto-merge. Errors identify the failed step, GitHub status and request ID when available, without dumping request headers or webhook secrets. To retry after fixing a token, use **Settings → Webhooks → Recent Deliveries → Redeliver** on the original Weblate delivery (`opened` or `synchronize`), not on a manually generated label event.

### Some options

You can update some options from the `serverless.yml` file:

- `NAMESPACE`: change the namespace used in the PR check (displayed at the bottom of each PR)

## Info

Inspired from [20minutes/serverless-github-check](https://github.com/20minutes/serverless-github-check).
