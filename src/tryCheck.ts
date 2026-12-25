import { checkUrl } from "./fetcher";

async function main() {
  const url = process.argv[2];
  if (!url) {
    console.error("Usage: npx tsx src/tryCheck.ts <url>");
    process.exit(1);
  }
  console.log(await checkUrl(url));
}

void main();