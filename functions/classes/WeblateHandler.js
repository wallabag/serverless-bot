import { Handler } from './Handler.js'

export class WeblateHandler extends Handler {
  async handle(body) {
    const response = this.validateEvent(body)

    if (response !== true) {
      console.info('Weblate event validation stopped processing', response)

      return response
    }

    const context = {
      repository: body.repository.full_name,
      pullRequest: body.pull_request.number,
      action: body.action,
      author: body.pull_request.user.login,
      sender: body.sender.login,
      state: body.pull_request.state,
      draft: body.pull_request.draft,
      headSha: body.pull_request.head?.sha,
    }

    console.info('Weblate PR event received', {
      ...context,
      autoMergeEnabled: Boolean(body.pull_request.auto_merge),
    })

    if (body.pull_request.user.login !== 'weblate' || body.sender.login !== 'weblate') {
      console.info('Skipping PR: author or sender is not Weblate', context)

      return {
        statusCode: 204,
        body: 'PR is not from Weblate',
      }
    }

    if (!['opened', 'reopened', 'synchronize', 'ready_for_review'].includes(body.action)) {
      console.info('Skipping PR: unsupported action', context)

      return {
        statusCode: 204,
        body: 'PR event ignored',
      }
    }

    if (body.pull_request.state !== 'open') {
      console.info('Skipping PR: PR is not open', context)

      return {
        statusCode: 204,
        body: 'PR event ignored',
      }
    }

    const owner = body.repository.owner.login
    const repo = body.repository.name
    const pullRequest = body.pull_request
    let step = 'label'

    try {
      console.info('Adding Translations label', context)

      await this.githubClient.request(
        `POST /repos/${owner}/${repo}/issues/${pullRequest.number}/labels`,
        {
          labels: ['Translations'],
        }
      )

      console.info('Translations label applied', context)

      if (!pullRequest.draft) {
        step = 'approval'
        console.info('Approving PR head commit', context)

        await this.githubClient.rest.pulls.createReview({
          owner,
          repo,
          pull_number: pullRequest.number,
          commit_id: pullRequest.head.sha,
          event: 'APPROVE',
        })

        console.info('PR head commit approved', context)

        if (!pullRequest.auto_merge) {
          step = 'auto-merge'
          console.info('Enabling auto-merge', { ...context, mergeMethod: 'MERGE' })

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

          console.info('Auto-merge enabled', context)
        } else {
          console.info('Skipping auto-merge activation: already enabled', {
            ...context,
            mergeMethod: pullRequest.auto_merge.merge_method,
          })
        }
      } else {
        console.info('Skipping approval and auto-merge: PR is a draft', context)
      }
    } catch (e) {
      console.error('Weblate PR automation failed', {
        ...context,
        step,
        status: e.status,
        message: e.message,
        requestId:
          e.response?.headers?.['x-github-request-id'] ?? e.headers?.['x-github-request-id'],
      })

      return {
        statusCode: 500,
        body: `Process finished with error: ${e.message}`,
      }
    }

    console.info('Weblate PR processing finished', context)

    return {
      statusCode: 204,
      body: 'Process finished',
    }
  }
}
