# `app/community-annotations/`: annotating a dataset together, through GitHub

What a person votes and suggests for the categories of a dataset, kept in this browser and synced
with a GitHub repository through one Cloudflare Worker (`annotation-worker/`, beside `assets/`). This folder is the model and the transport;
the interface is `app/ui/modules/community-annotation-controls.js` with
`app/ui/modules/community-annotation/`. What a repository must hold and how sign-in works:
`REPO_SETUP.md`. For a person: the user guide's Community annotation pages.

A **scope** is one dataset, one repository and branch, and one GitHub user (by numeric id, never by
name). Everything kept here is kept by its scope, so two projects, or two people on one computer,
never mix.

## Modules

| Module | What it does |
| --- | --- |
| **The session** | |
| `session.js` | What the person voted, suggested and commented, and the merged view of everyone's files (`CommunityAnnotationSession`), kept in this browser and never syncing by itself |
| `author-changes.js` | The merges and column settings after a Pull: the repository's, with what an author changed here and has not published |
| `wire-contract.js` | The one contract of the repository's files: every file is checked by it before it is published, cached or merged. The template repository states the same as JSON Schemas |
| `consensus-codes.js` | The consensus column of an annotated field, category for category |
| `field-names.js` | The names annotations are keyed on: the dataset's own, never a local rename |
| `profile-identifiers.js`, `orcid-client.js` | The identity a person may add (ORCID, LinkedIn): its exact form, and ORCID's public records |
| `cap-api.js` | Cell type lookup on the Cell Annotation Platform, through the Worker |
| **Scope and access** | |
| `runtime-context.js` | The scope of the dataset shown, for every caller, whether annotation is open there (`isAnnotationOpen`, which changes nothing), and whether this tab holds it or is paused. Only the annotation controls move the session to a scope |
| `cache-scope.js` | The keys a scope's data is kept under |
| `scope-lock.js` | One active tab a scope, so two tabs never overwrite each other |
| `repo-store.js` | Which repository a dataset is connected to |
| `access-store.js` | Whether the person is an author (may change the repository's settings) or an annotator |
| `connection-events.js` | The event that a repository was connected or disconnected |
| `auto-pull-preferences.js` | How often a Pull runs by itself |
| **GitHub** | |
| `github-auth.js` | Sign-in: the redirect to the Worker and back, the token kept for the tab's session |
| `github-sync.js` | Pull and Publish (`CommunityAnnotationGitHubSync`): what is read, what is written, a fork where the person may not push |
| `github-reference.js` | The exact form of `owner/repo@branch` |
| `file-cache.js` | The files the last Pull read, so the next reads only what changed and a page opened again shows everybody's work before it |
| `worker-request.js` | One request to the Worker, through the app's one transport |
| **The Worker** | |
| `worker-contract.js` | What the Worker and the page agree on: its routes, version and headers |

## Changing the contract

A change to a file's shape is a change of `wire-contract.js`, of the schemas and the validator in the
template repository (`cellucid-annotation`), and of the corpus both are held to
(`tests/community-annotation-contract-corpus.test.mjs`). A change to a route is a change of
`worker-contract.js` and needs the Worker deployed, which is the owner's.

## Tests

`tests/community-annotation-*.test.mjs`, named after what each holds: `wire-contract`,
`pull-pipeline`, `publication-contract`, `worker-contract`, `tab-pause`, `consensus-column-contract`.
Why it is built so: developer doc 35.
