from fastapi.testclient import TestClient
from server.app import create_app
from server.config import Settings


def test_articles_crud(tmp_path):
    source = tmp_path / 'sources'
    source.mkdir()
    with TestClient(create_app(Settings(source_dir=source, data_dir=tmp_path / 'data')), base_url='http://localhost:8000', headers={'origin': 'http://localhost:8000'}) as client:
        payload = {'title': '文章', 'category': '技术复盘', 'body': '# 正文', 'tags': ['实践']}
        created = client.post('/api/articles', json=payload)
        assert created.status_code == 201
        article = created.json()
        assert client.get('/api/articles').json()['items'][0]['title'] == '文章'
        assert client.get('/api/articles/' + article['id']).json()['body'] == '# 正文'
        assert client.put('/api/articles/' + article['id'], json={**payload, 'title': '更新'}).json()['title'] == '更新'
        assert client.delete('/api/articles/' + article['id']).status_code == 204
        assert client.get('/api/articles/' + article['id']).status_code == 404
