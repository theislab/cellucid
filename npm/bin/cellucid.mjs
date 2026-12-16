#!/usr/bin/env node
/**
 * Placeholder CLI for the reserved `cellucid` npm name.
 *
 * Prints where the real entry points live. If a local-serving CLI ships later
 * (`npx cellucid` starting the web app on localhost for offline or firewalled
 * environments), it replaces this file.
 */

import { app, docs, python, r, repository } from "../index.mjs";

const message = `
Cellucid — see every cell. Query any gene. Explore in 2D and 3D.

This npm package is a name reservation, released under the same version as
each Cellucid release. Cellucid is not published as a JavaScript library yet;
there is nothing to run here.

  Use the app        ${app}
  Documentation      ${docs}

  Python             pip install cellucid
  R                  remotes::install_github("theislab/cellucid-r")
                     (install.packages("cellucid") once CRAN lists this version)

  PyPI               ${python}
  R source           ${r}
  Web app source     ${repository}

Want an offline or self-hosted build (\`npx cellucid\` serving the app on
localhost)? That is the use case this package name is held for — open an
issue at ${repository}/issues or write to hello@cellucid.com
`;

process.stdout.write(`${message.trim()}\n`);
