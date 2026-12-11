import { readStimulusConfig, readStimulusOverride } from "./stimulus/config.ts";
import { runStimulus } from "./stimulus/turn.ts";

// One process is one stimulus turn: read config, connect, send at most one transaction, exit.
// A configuration failure throws here, before any line, as the bot's does.
await runStimulus({
  config: await readStimulusConfig(process.env),
  override: readStimulusOverride(process.env),
  random: Math.random,
});
