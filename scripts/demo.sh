#!/bin/bash

# Demo script for guardz-fetcher URL fetching service
# Usage: ./scripts/demo.sh [base_url]

set -e

BASE_URL="${1:-http://localhost:3000}"
BLUE='\033[0;34m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${BLUE}=== Guardz Fetcher Demo ===${NC}\n"

# Health check
echo -e "${YELLOW}1. Checking service health...${NC}"
curl -s "$BASE_URL/health" | jq .
echo

# Submit a job with mixed URLs
echo -e "${YELLOW}2. Submitting job with 4 URLs...${NC}"
RESPONSE=$(curl -s -X POST "$BASE_URL/urls" \
  -H "Content-Type: application/json" \
  -d '{
    "urls": [
      "https://example.com",
      "https://httpbin.org/delay/1",
      "https://httpbin.org/status/404",
      "https://httpbin.org/get"
    ]
  }')

JOB_ID=$(echo "$RESPONSE" | jq -r '.jobId')
echo "Job created: $JOB_ID"
echo

# Poll for completion
echo -e "${YELLOW}3. Polling for results...${NC}"
while true; do
  RESULT=$(curl -s "$BASE_URL/urls/$JOB_ID")
  STATUS=$(echo "$RESULT" | jq -r '.status')

  echo -n "  Status: $STATUS"

  if [ "$STATUS" = "COMPLETED" ] || [ "$STATUS" = "FAILED" ]; then
    echo
    break
  fi

  # Show progress
  SUCCESS=$(echo "$RESULT" | jq -r '.successCount // 0')
  FAILED=$(echo "$RESULT" | jq -r '.failedCount // 0')
  TOTAL=$(echo "$RESULT" | jq -r '.totalUrls')
  echo " (processed: $((SUCCESS + FAILED))/$TOTAL)"

  sleep 0.5
done

# Show final results
echo
echo -e "${YELLOW}4. Final results:${NC}"
echo "$RESULT" | jq '{
  jobId,
  status,
  totalUrls,
  successCount,
  failedCount,
  totalDuration: (.totalDuration | tostring + "ms"),
  results: [.results[] | {
    url,
    status,
    httpStatus,
    duration: (if .duration then (.duration | tostring + "ms") else null end),
    bodyPreview: (if .responseBody then (.responseBody | .[0:100] + "...") else null end),
    error
  }]
}'

echo
echo -e "${GREEN}Demo complete!${NC}"
