#!/usr/bin/env node
import fs from "node:fs";

const faultlineUrl = (process.env.FAULTLINE_URL || "http://127.0.0.1:5000").replace(/\/+$/, "");
const apiKey = process.env.FAULTLINE_API_KEY || "";
const projectId = process.env.FAULTLINE_PROJECT_ID || "";
const targetBaseUrl = process.env.TARGET_BASE_URL || "";
const githubToken = process.env.GITHUB_TOKEN || "";
const githubRepo = process.env.GITHUB_REPOSITORY || "";
const prNumber = process.env.PR_NUMBER || "";
const runProbes = process.env.FAULTLINE_RUN_PROBES !== "false";
const runGoldenReplay = process.env.FAULTLINE_RUN_REPLAY !== "false";

if (!apiKey) {
  console.error("ERROR: FAULTLINE_API_KEY is required.");
  process.exit(1);
}

async function postOrUpdatePrComment(body) {
  if (!githubToken || !githubRepo || !prNumber) {
    return;
  }
  const headers = {
    Authorization: `Bearer ${githubToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "faultline-bot",
  };
  const commentsUrl = `https://api.github.com/repos/${githubRepo}/issues/${prNumber}/comments`;
  const existingResp = await fetch(commentsUrl, { headers });
  if (existingResp.ok) {
    const comments = await existingResp.json();
    const prev = comments.find((c) => c.body?.includes("<!-- faultline-pr-gate -->"));
    if (prev) {
      await fetch(`https://api.github.com/repos/${githubRepo}/issues/comments/${prev.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ body }),
      });
      return;
    }
  }
  await fetch(commentsUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ body }),
  });
}

async function main() {
  console.log(`Running FaultLine CI Gate against ${faultlineUrl}...`);
  const resp = await fetch(`${faultlineUrl}/api/ci/gate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
    },
    body: JSON.stringify({
      projectId: projectId || undefined,
      targetBaseUrl: targetBaseUrl || undefined,
      runProbes,
      runGoldenReplay,
    }),
  });

  const data = await resp.json();
  if (!resp.ok && resp.status !== 422) {
    console.error("FaultLine CI Gate error:", data.error || resp.status);
    process.exit(1);
  }

  console.log("\n" + (data.prComment || JSON.stringify(data, null, 2)) + "\n");

  if (process.env.GITHUB_STEP_SUMMARY && data.prComment) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${data.prComment}\n`);
  }

  await postOrUpdatePrComment(data.prComment);

  if (!data.passed) {
    console.error("FaultLine CI Gate FAILED — blocking merge.");
    process.exit(1);
  }

  console.log("FaultLine CI Gate PASSED.");
}

main().catch((err) => {
  console.error("FaultLine CI Gate crashed:", err.message);
  process.exit(1);
});
