import { Handler } from './Handler.js'

export class WeblateHandler extends Handler {
  async handle(body) {
    const response = this.validateEvent(body)

    if (response !== true) {
      return response
    }

    console.info(`Working on repo ${body.repository.full_name} for PR #${body.pull_request.number}`)

    if (body.pull_request.user.login !== 'weblate' || body.sender.login !== 'weblate') {
      return {
        statusCode: 204,
        body: 'PR is not from Weblate',
      }
    }

    if (
      !['opened', 'reopened', 'synchronize', 'ready_for_review'].includes(body.action) ||
      body.pull_request.state !== 'open'
    ) {
      return {
        statusCode: 204,
        body: 'PR event ignored',
      }
    }

    const owner = body.repository.owner.login
    const repo = body.repository.name
    const pullRequest = body.pull_request

    try {
      await this.githubClient.request(
        `POST /repos/${owner}/${repo}/issues/${pullRequest.number}/labels`,
        {
          labels: ['Translations'],
        }
      )

      console.info('Labelled!')

      if (!pullRequest.draft) {
        await this.githubClient.rest.pulls.createReview({
          owner,
          repo,
          pull_number: pullRequest.number,
          commit_id: pullRequest.head.sha,
          event: 'APPROVE',
        })

        console.info('Approved!')

        if (!pullRequest.auto_merge) {
          await this.githubClient.graphql(
            `mutation($pullRequestId: ID!) {
              enablePullRequestAutoMerge(input: {pullRequestId: $pullRequestId, mergeMethod: MERGE}) {
                pullRequest { id }
              }
            }`,
            {
              pullRequestId: pullRequest.node_id,
            }
          )

          console.info('Auto-merge enabled!')
        }
      }
    } catch (e) {
      console.error(e)

      return {
        statusCode: 500,
        body: `Process finished with error: ${e.message}`,
      }
    }

    return {
      statusCode: 204,
      body: 'Process finished',
    }
  }
}
