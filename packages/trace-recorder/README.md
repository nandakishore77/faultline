# @faultline/trace-recorder

Zero-dependency Express middleware for **FaultLine Phase 2 (TraceReplay & Schema Drift Detection)**.

Passively records 2xx JSON response contracts as **Golden Traces** in FaultLine without adding latency to your API.

## Install

```bash
npm install @faultline/trace-recorder
```

## Usage (1-Line Setup)

```js
import express from "express";
import { faultlineTraceRecorder } from "@faultline/trace-recorder";

const app = express();
app.use(express.json());

app.use(
  faultlineTraceRecorder({
    apiKey: process.env.FAULTLINE_API_KEY,
    projectId: process.env.FAULTLINE_PROJECT_ID,
    orchestratorUrl: process.env.FAULTLINE_URL || "http://127.0.0.1:5000",
    sampleRate: 1.0,
  })
);
```

## Publish to npm

```bash
cd packages/trace-recorder
npm publish --access public
```
