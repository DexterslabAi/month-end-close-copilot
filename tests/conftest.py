import pytest

from close_copilot.agent import OfflineAgent
from close_copilot.data_gen import build_dataset
from close_copilot.engine import CloseEngine
from close_copilot.pipeline import records
from close_copilot.tools import CloseTools


@pytest.fixture(scope="session")
def data():
    return build_dataset()


@pytest.fixture(scope="session")
def engine(data):
    return CloseEngine(data)


@pytest.fixture(scope="session")
def results(engine):
    return {r.item_id: r for r in engine.run()}


@pytest.fixture(scope="session")
def review(data, engine, results):
    agent = OfflineAgent(CloseTools(data, engine))
    recs = records(data)
    cache = {}

    def _review(item_id):
        if item_id not in cache:
            cache[item_id] = agent.review(recs[item_id], results[item_id])
        return cache[item_id]
    return _review
