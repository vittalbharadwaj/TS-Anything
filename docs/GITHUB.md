# First GitHub upload with GitHub Desktop

Use the ZIP that includes `.git`. This guide preserves the existing commits. Only the repository owner or someone they authorize should upload it.

## 1. Check privacy before uploading

1. Extract the ZIP to a new folder. Keep the ZIP as your backup. Open the inner `ts-anything` folder that contains `README.md`, `package.json` and the hidden `.git` directory. Never upload the ZIP as a release asset.
2. Read the [local scan findings](runs/launch.md#privacy-review). The original commits include a personal email. Anyone with repository access can read those commits. **Pause before upload if that is unacceptable.** Changing a setting now affects future commits only. Agree on a cleanup plan with the history owner before any rewrite.
3. Install [GitHub Desktop](https://desktop.github.com/) and sign in to the intended account. Under **File → Options → Git** on Windows or **GitHub Desktop → Settings → Git** on macOS, choose your GitHub-provided no-reply address for new commits if desired.
4. Choose **File → Add local repository**. Select the extracted `ts-anything` folder and click **Add repository**. If asked to create a repository, cancel and check the folder and ZIP. **History** should show the launch commit above `e9e10b3`. Check **Current branch** is `main` and **Changes** has no unexpected files. Never add private recordings, tokens, runtime state or local archives.

## 2. Publish privately

1. Click **Publish repository** in Desktop. Check the owner and name `ts-anything`. Paste the [description](LAUNCH.md#github-description) and **leave “Keep this code private” checked**. If Desktop shows an existing remote or a conflicting repository, stop and confirm the destination before pushing.
2. Click **Publish repository** once. Choose **Repository → View on GitHub** and check for the **Private** badge. Use the gear beside **About** to add the [topics](LAUNCH.md#topics).
3. Open **Actions → CI** and select the run for the latest commit on `main`. The initial push should start CI. If no run appears, review **Settings → Actions → General**, repository policy and available runner minutes. Once enabled, choose **Actions → CI → Run workflow → main**. Leave **Release** alone. CI builds local packages. Release can publish to a registry.

## 3. Wait for six green jobs

- Check Ubuntu, macOS and Windows, each on Node 20 and 22. Open the latest run and compare its commit with Desktop's **History**. Skipped, cancelled or pending jobs do not count as passes.
- On failure, open the red job and expand the first failed step. Fix it locally, review **Changes**, enter a summary, click **Commit to main**, then **Push origin**. Inspect the new CI run. Keep the repository private throughout.
- Review the history email, tracked files, logs and workflow output again. Confirm the owner accepts what will become public. Keep the existing license and upstream notices. Check the README's quick start in a clean checkout. Review [security guidance](../SECURITY.md) and decide who will receive private reports.

## 4. Optional public launch

Only after all six jobs pass on the exact launch commit and the owner approves public visibility, open **Settings → General → Danger Zone → Change repository visibility** on GitHub. Read the consequences, choose **Make public** and follow GitHub's confirmation prompts. Anyone can then copy the history. Staying private is fine.

Enable **Private vulnerability reporting** in repository security settings when available. Check the README, logs and links in a signed-out browser before using the [launch drafts](LAUNCH.md). A public GitHub repository does not establish npm availability.
