import { buildApp } from "./app";
import { config } from "./config";

buildApp().listen(config.port, () => {
  console.log(`API listening on :${config.port}`);
});