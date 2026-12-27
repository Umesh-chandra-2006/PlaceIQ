import hmac
import os

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel
from scraper import scrape_job_url
from dotenv import load_dotenv

load_dotenv()

app = FastAPI()

if not os.getenv("SCRAPER_API_KEY"):
    print("WARNING: SCRAPER_API_KEY is not set. Anyone who can reach this service can use it.")


def require_key(x_api_key: str = Header(default="")):
    """Only the PlaceIQ server may call the scraper. Not enforced when no key is set."""
    expected = os.getenv("SCRAPER_API_KEY", "")
    if expected and not hmac.compare_digest(x_api_key.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Invalid scraper key")


class ScrapeRequest(BaseModel):
    url: str


@app.post("/scrape", dependencies=[Depends(require_key)])
async def scrape(req: ScrapeRequest):
    try:
        result = await scrape_job_url(req.url)
        return result
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/health")
def health():
    return {"status": "ok"}

