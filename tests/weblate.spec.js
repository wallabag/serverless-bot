import { createHmac } from 'node:crypto'
import fetchMock from '@fetch-mock/vitest'
import { WeblateHandler } from '../functions/classes/WeblateHandler.js'
import { handler } from '../functions/weblate.js'

function webhookEvent(payload) {
  const body = JSON.stringify(payload)

  return {
    body,
    headers: {
      'X-Hub-Signature-256': `sha256=${createHmac('sha256', 'webhook-secret').update(body).digest('hex')}`,
    },
  }
}

beforeEach(() => {
  vi.stubEnv('GITHUB_WEBHOOK_SECRET', 'webhook-secret')
  fetchMock.mockGlobal()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  fetchMock.mockRestore()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Validating webhook signature', () => {
  test.each([undefined, '', 'sha1=invalid', 'sha256=abc', `sha256=${'0'.repeat(64)}`])(
    'rejects an invalid or missing signature: %s',
    async (signature) => {
      const response = await handler({
        body: '{}',
        headers: { 'x-hub-signature-256': signature },
      })

      expect(response).toEqual({ statusCode: 401, body: 'Invalid webhook signature' })
      expect(console.warn).toHaveBeenCalledOnce()
      expect(fetch).not.toHaveFetched()
    }
  )

  test('rejects a request without headers', async () => {
    const response = await handler({ body: '{}' })

    expect(response.statusCode).toBe(401)
    expect(console.warn).toHaveBeenCalledWith(
      'Rejecting Weblate webhook: missing or malformed signature'
    )
    expect(fetch).not.toHaveFetched()
  })

  test('rejects a modified payload', async () => {
    const event = webhookEvent({})
    event.body = '{"pull_request":{}}'

    const response = await handler(event)

    expect(response.statusCode).toBe(401)
    expect(console.warn).toHaveBeenCalledWith('Rejecting Weblate webhook: signature mismatch')
    expect(fetch).not.toHaveFetched()
  })

  test('fails closed when the secret is not configured', async () => {
    vi.stubEnv('GITHUB_WEBHOOK_SECRET', '')

    const response = await handler(webhookEvent({}))

    expect(response).toEqual({
      statusCode: 500,
      body: 'GitHub webhook secret is not configured',
    })
    expect(console.error).toHaveBeenCalledWith(
      'Rejecting Weblate webhook: GitHub webhook secret is not configured'
    )
    expect(fetch).not.toHaveFetched()
  })

  test('accepts a lowercase signature header', async () => {
    const event = webhookEvent({})
    event.headers = { 'x-hub-signature-256': event.headers['X-Hub-Signature-256'] }

    const response = await handler(event)

    expect(response.body).toBe('Event is not a Pull Request')
  })
})

describe('Validating GitHub event', () => {
  test('bad event body', async () => {
    const response = await handler(webhookEvent({}))

    expect(response).toEqual({
      body: 'Event is not a Pull Request',
      statusCode: 500,
    })
    expect(console.info).toHaveBeenCalledWith(
      'Weblate event validation stopped processing',
      response
    )
  })

  test('hook event does not include PR', async () => {
    const githubEvent = {
      zen: 'Speak like a human.',
      hook_id: 1,
      hook: {
        events: ['issue', 'push'],
      },
      repository: {
        full_name: '20minutes/serverless-github-check',
      },
      sender: {
        login: 'diego',
      },
    }

    const response = await handler(webhookEvent(githubEvent))

    expect(response).toEqual({
      body: 'This webhook needs the "pull_request" event. Please tick it.',
      statusCode: 500,
    })
  })

  test('hook event is ok', async () => {
    const githubEvent = {
      zen: 'Speak like a human.',
      hook_id: 1,
      hook: {
        events: ['pull_request', 'push'],
      },
      repository: {
        full_name: '20minutes/serverless-github-check',
      },
      sender: {
        login: 'diego',
      },
    }

    const response = await handler(webhookEvent(githubEvent))

    expect(response).toEqual({
      body: 'Hello diego, the webhook is now enabled for 20minutes/serverless-github-check, enjoy!',
      statusCode: 200,
    })
  })

  test('hook event for an organization is ok', async () => {
    const githubEvent = {
      zen: 'Speak like a human.',
      hook_id: 1,
      hook: {
        events: ['pull_request', 'push'],
      },
      organization: {
        login: '20minutes',
      },
      sender: {
        login: 'diego',
      },
    }

    const response = await handler(webhookEvent(githubEvent))

    expect(response).toEqual({
      body: 'Hello diego, the webhook is now enabled for the organization 20minutes, enjoy!',
      statusCode: 200,
    })
  })
})

describe('Automate Weblate PRs', () => {
  const labelsUrl = 'https://api.github.com/repos/foo/bar/issues/42/labels'
  const reviewsUrl = 'https://api.github.com/repos/foo/bar/pulls/42/reviews'
  const graphqlUrl = 'https://api.github.com/graphql'
  let githubEvent
  let weblate

  beforeEach(() => {
    githubEvent = {
      action: 'opened',
      pull_request: {
        user: { login: 'weblate' },
        number: 42,
        node_id: 'PR_42',
        state: 'open',
        draft: false,
        head: { sha: 'abc123' },
        auto_merge: null,
      },
      repository: {
        name: 'bar',
        full_name: 'foo/bar',
        owner: { login: 'foo' },
      },
      sender: { login: 'weblate' },
    }
    weblate = new WeblateHandler('GH_TOKEN')
  })

  test.each(['author', 'sender'])('ignores a non-Weblate %s', async (source) => {
    if (source === 'author') {
      githubEvent.pull_request.user.login = 'j0k3r'
    } else {
      githubEvent.sender.login = 'j0k3r'
    }

    const response = await weblate.handle(githubEvent)

    expect(response).toEqual({ body: 'PR is not from Weblate', statusCode: 204 })
    expect(console.info).toHaveBeenCalledWith(
      'Skipping PR: author or sender is not Weblate',
      expect.objectContaining({
        repository: 'foo/bar',
        pullRequest: 42,
        author: githubEvent.pull_request.user.login,
        sender: githubEvent.sender.login,
      })
    )
    expect(fetch).not.toHaveFetched()
  })

  test('explains why manually adding a label does not trigger automation', async () => {
    githubEvent.action = 'labeled'
    githubEvent.sender.login = 'j0k3r'

    const response = await weblate.handle(githubEvent)

    expect(response.statusCode).toBe(204)
    expect(console.info).toHaveBeenLastCalledWith(
      'Skipping PR: author or sender is not Weblate',
      expect.objectContaining({ action: 'labeled', author: 'weblate', sender: 'j0k3r' })
    )
    expect(fetch).not.toHaveFetched()
  })

  test.each(['opened', 'reopened', 'synchronize', 'ready_for_review'])(
    'labels, approves the head commit and enables auto-merge on %s',
    async (action) => {
      githubEvent.action = action
      fetchMock
        .post(labelsUrl, 200)
        .post(reviewsUrl, 200)
        .post(graphqlUrl, {
          data: { enablePullRequestAutoMerge: { pullRequest: { id: 'PR_42' } } },
        })

      const response = await handler(webhookEvent(githubEvent))

      expect(response).toEqual({ body: 'Process finished', statusCode: 204 })
      expect(fetch).toHaveFetchedTimes(3)
      expect(fetch).toHaveNthFetched(1, labelsUrl, { body: { labels: ['Translations'] } })
      expect(fetch).toHaveNthFetched(2, reviewsUrl, {
        body: { event: 'APPROVE', commit_id: 'abc123' },
      })
      expect(fetch).toHaveNthFetched(3, graphqlUrl)
      const payload = JSON.parse(fetchMock.callHistory.calls(graphqlUrl)[0].options.body)
      expect(payload.variables).toEqual({ pullRequestId: 'PR_42' })
      expect(payload.query).toContain('enablePullRequestAutoMerge')
      expect(payload.query).toContain('mergeMethod: MERGE')
      const context = expect.objectContaining({
        repository: 'foo/bar',
        pullRequest: 42,
        action,
        headSha: 'abc123',
      })
      for (const message of [
        'Weblate PR event received',
        'Adding Translations label',
        'Translations label applied',
        'Approving PR head commit',
        'PR head commit approved',
        'Enabling auto-merge',
        'Auto-merge enabled',
        'Weblate PR processing finished',
      ]) {
        expect(console.info).toHaveBeenCalledWith(message, context)
      }
    }
  )

  test.each([
    'closed',
    'labeled',
    'unlabeled',
    'edited',
    'auto_merge_enabled',
    'auto_merge_disabled',
  ])('ignores the %s action', async (action) => {
    githubEvent.action = action

    const response = await weblate.handle(githubEvent)

    expect(response).toEqual({ body: 'PR event ignored', statusCode: 204 })
    expect(console.info).toHaveBeenCalledWith(
      'Skipping PR: unsupported action',
      expect.objectContaining({ action })
    )
    expect(fetch).not.toHaveFetched()
  })

  test('ignores a closed PR', async () => {
    githubEvent.pull_request.state = 'closed'

    const response = await weblate.handle(githubEvent)

    expect(response.statusCode).toBe(204)
    expect(console.info).toHaveBeenCalledWith(
      'Skipping PR: PR is not open',
      expect.objectContaining({ state: 'closed' })
    )
    expect(fetch).not.toHaveFetched()
  })

  test('labels a draft without approving or enabling auto-merge', async () => {
    githubEvent.pull_request.draft = true
    fetchMock.post(labelsUrl, 200)

    const response = await weblate.handle(githubEvent)

    expect(response.statusCode).toBe(204)
    expect(fetch).toHaveFetchedTimes(1)
    expect(fetch).toHaveFetched(labelsUrl)
    expect(console.info).toHaveBeenCalledWith(
      'Skipping approval and auto-merge: PR is a draft',
      expect.objectContaining({ draft: true })
    )
  })

  test('does not re-enable auto-merge when it is already enabled', async () => {
    githubEvent.pull_request.auto_merge = { merge_method: 'squash' }
    fetchMock.post(labelsUrl, 200).post(reviewsUrl, 200)

    const response = await weblate.handle(githubEvent)

    expect(response.statusCode).toBe(204)
    expect(fetch).toHaveFetchedTimes(2)
    expect(fetch).not.toHaveFetched(graphqlUrl)
    expect(console.info).toHaveBeenCalledWith(
      'Skipping auto-merge activation: already enabled',
      expect.objectContaining({ mergeMethod: 'squash' })
    )
  })

  test.each(['label', 'approval', 'auto-merge'])('reports a failed %s and stops', async (step) => {
    const forbidden = {
      status: 403,
      headers: { 'x-github-request-id': 'github-request-42' },
      body: { message: 'Forbidden' },
    }
    fetchMock.post(labelsUrl, step === 'label' ? forbidden : 200)
    fetchMock.post(reviewsUrl, step === 'approval' ? forbidden : 200)
    fetchMock.post(graphqlUrl, {
      status: 200,
      headers: { 'x-github-request-id': 'github-request-42' },
      body: { errors: [{ message: 'Auto-merge is not allowed' }] },
    })

    const response = await weblate.handle(githubEvent)

    expect(response.statusCode).toBe(500)
    expect(response.body).toContain('Process finished with error:')
    expect(console.error).toHaveBeenCalledWith(
      'Weblate PR automation failed',
      expect.objectContaining({
        repository: 'foo/bar',
        pullRequest: 42,
        step,
        requestId: 'github-request-42',
      })
    )
    if (step !== 'auto-merge') {
      expect(console.error).toHaveBeenCalledWith(
        'Weblate PR automation failed',
        expect.objectContaining({ status: 403, requestId: 'github-request-42' })
      )
    }
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('GH_TOKEN')
    expect(console.info).not.toHaveBeenCalledWith(
      'Weblate PR processing finished',
      expect.anything()
    )
    expect(fetch).toHaveFetchedTimes(['label', 'approval', 'auto-merge'].indexOf(step) + 1)
  })
})
