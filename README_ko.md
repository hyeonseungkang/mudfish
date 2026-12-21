# mudfish

[English](./README.md) | 한국어

**이 패키지는 Mudfish(미꾸라지)의 공식 npm 패키지가 아닌 비공식 패키지입니다.**

미꾸라지 중계 서버를 조회하고, 조건에 맞는 서버를 선택하여 Node.js용 인증
프록시 Agent를 만드는 ESM 패키지입니다. Node.js 20.18.1 이상을 사용합니다.
TypeScript 타입 선언을 포함하므로 별도의 타입 패키지 없이 사용할 수 있습니다.

```sh
pnpm add mudfish
```

## 사용법

인증 정보는 생성자 파라미터 `username`, `password`로 전달합니다.
서버 조회에는 인증이 필요하지 않으며, Agent 생성 시에만 아이디와 비밀번호를 확인합니다.

```js
import Mudfish from 'mudfish';

const mudfish = new Mudfish({
  username: 'your-id',
  password: 'your-password',
});

const servers = await mudfish.getServers({
  country: ['KR', 'JP'],
  filter: { congestion: 'asc', traffic: 'desc' },
  limit: 5,
});

const best = await mudfish.getBestServer({
  country: 'KR',
  filter: { congestion: 'asc', steal: 'asc' },
  weights: { congestion: 3, steal: 1, wait: 1 },
});
if (!best) throw new Error('조건에 맞는 서버가 없습니다.');

const agent = mudfish.createHttpsProxyAgent(best);
// Node.js https.get(url, { agent }) 등에 전달하고, 사용 후 agent.destroy() 호출
```

대안으로 `MUDFISH_USERNAME`, `MUDFISH_PASSWORD` 환경변수를 설정하고
`new Mudfish()`를 사용할 수 있습니다. 생성자 값이 환경변수보다 우선합니다.
환경변수 설정 예시는 `.env.example`을 참고하세요.
패키지가 `.env` 파일을 자동으로 읽지는 않습니다.

### Axios

Axios는 사용하는 애플리케이션에서 설치합니다. `createProxyAgents()`는
`httpAgent`, `httpsAgent`, `proxy: false`를 반환하므로 요청 옵션에 펼쳐 넣습니다.
`proxy: false`는 Axios의 프록시 자동 설정과 Agent가 중복 적용되는 것을 방지합니다.

```js
import axios from 'axios';
import Mudfish from 'mudfish';

const mudfish = new Mudfish({
  username: 'your-id',
  password: 'your-password',
});
const server = await mudfish.getBestServer({ country: 'JP' });
if (!server) throw new Error('조건에 맞는 서버가 없습니다.');

const agents = mudfish.createProxyAgents(server, { protocol: 'socks5h' });
try {
  const response = await axios.get('https://myip.mudfish.net', {
    ...agents,
    timeout: 15_000,
  });
  console.log(response.data);
} finally {
  // SOCKS는 양쪽 속성에 같은 Agent를 반환하므로 한 번만 정리
  for (const agent of new Set([agents.httpAgent, agents.httpsAgent])) agent.destroy();
}
```

### 서버 조회 API

`Mudfish`는 기본 export와 named export로 제공합니다. 생성자는
`{ username, password, timeoutMs = 15000, fetch = globalThis.fetch }`를 받습니다.
`fetch` 교체는 테스트나 사용자 정의 요청 처리에 사용할 수 있습니다.

TypeScript에서는 `Server`, `ServerQueryOptions`, `BestServerOptions`, `ServerFilter`,
`ProxyOptions` 등의 타입도 가져올 수 있습니다.

```ts
import Mudfish, { type ServerQueryOptions } from 'mudfish';

const options: ServerQueryOptions = {
  country: 'KR',
  filter: { congestion: 'asc', traffic: 'desc' },
};
const servers = await new Mudfish().getServers(options);
```

매 조회마다 [서버 상태 페이지](https://mudfish.net/server/status)의 지표와
[공식 서버 API](https://mudfish.net/api/staticnodes)의 주소를 `sid`로 결합합니다.
캐시를 사용하지 않으며 두 요청의 응답 본문 수신까지 `timeoutMs`를 적용합니다.
HTTP 오류, JSON 오류, 예상과 다른 응답 구조는 예외로 전달합니다.

| 메서드 | 반환값 |
| --- | --- |
| `getServers(options?)` | 조건에 맞는 서버 배열 |
| `getServer(sid, { signal }?)` | 숫자 서버 ID에 해당하는 서버 또는 `null` |
| `getBestServer(options?)` | 정렬 우선순위와 가중치 점수로 선택한 서버 또는 `null` |

`getServers()` 옵션은 다음과 같습니다. 필터 → 정렬 → 개수 제한 순서로 적용합니다.

| 옵션 | 설명 |
| --- | --- |
| `country` | 국가 코드 또는 코드 배열. 예: `'KR'`, `['kr', 'JP']`. 대소문자 무관 |
| `search` | 서버 이름에 포함된 문자열. 대소문자 무관 |
| `filter` | 항목별 정렬 방향 객체. 예: `{ congestion: 'asc', traffic: 'desc' }` |
| `sortBy` | `name`(기본), `sid`, `country`, `congestion`, `steal`, `wait`, `nic`, `traffic` 또는 `(a, b) => number` 비교 함수 |
| `order` | `asc`(기본) 또는 `desc`. 비교 함수에도 적용 |
| `limit` | 반환할 최대 개수. 0 이상 정수 |
| `signal` | 요청 취소용 `AbortSignal` |

`filter`는 `sid`, `name`, `country`, `congestion`, `steal`, `wait`, `nic`, `traffic`을
키로, `'asc'` 또는 `'desc'`를 값으로 받습니다. 객체에 작성한 키 순서가 우선순위이며,
앞 항목이 동률일 때 다음 항목을 비교합니다. 예를 들어
`{ congestion: 'asc', traffic: 'desc' }`는 혼잡도가 낮은 순서로, 혼잡도가 같으면
트래픽이 높은 순서로 정렬합니다. 함수는 받지 않습니다.
항목이 있는 `filter`는 `sortBy`/`order`보다 우선하며, 생략하거나 빈 객체를 전달하면
`sortBy`/`order`를 적용합니다. 서버 범위는 `country`와 `search`로 제한합니다.

필드 정렬 시 모든 항목이 동률이면 작은 `sid` 우선이며, 알 수 없는 값(`null`)은 정렬 방향과
관계없이 뒤로 보냅니다. 검색 결과가 없으면 빈 배열을 반환합니다.

서버 객체의 필드는 다음과 같습니다.

| 필드 | 의미 |
| --- | --- |
| `sid`, `name`, `country` | 서버 ID, 표시 이름, 두 글자 국가 코드 |
| `ip`, `hostname`, `privateIp` | 공인 IP, 호스트 이름, VPN 내부 IP |
| `steal`, `wait`, `nic` | CPU steal %, I/O wait %, NIC 오류 개수 |
| `traffic`, `congestion` | 최근 5분 트래픽(MB), 혼잡도 |
| `commercial`, `premium` | 유료/프리미엄 서버 분류 (`boolean` 또는 `null`) |

공개 응답에 없는 값은 `null`입니다. 주소 API에만 있고 상태 페이지에 없는 서버는
포함하지 않습니다. 상태 페이지에만 있는 서버는 주소를 `null`로 반환합니다.

### 최적 서버 선택

`getBestServer()`는 `country`, `search`, `filter`, `signal`과 `weights`를 받습니다.
`filter`에 항목이 있으면 해당 정렬 순서를 우선 적용하고, 모든 항목이 동률일 때
가중치 점수를 비교합니다. `filter`를 생략하거나 빈 객체로 전달하면 가중치 점수로 선택합니다.
점수는 각 지표의 **원래 값 × 가중치의 합**이며, 낮을수록 우선합니다.
기본 가중치는 아래와 같고, 전달한 키만 덮어씁니다.

```js
{ congestion: 1, steal: 1, wait: 1, nic: 1, traffic: 0 }
```

예를 들어 혼잡도만 고려하려면
`{ congestion: 1, steal: 0, wait: 0, nic: 0, traffic: 0 }`을 전달합니다.
가중치는 0 이상의 유한한 수이며 적어도 하나는 양수여야 합니다.
주소가 없거나, 양수 가중치를 적용할 지표가 누락된 서버는 선택에서 제외합니다.
정렬 우선순위와 점수가 모두 같으면 작은 `sid`를 선택하며, 후보가 없으면 `null`을 반환합니다.
이 선택은 공개 부하 지표를 비교하며 사용자와 서버 사이의 지연 시간을 측정하지 않습니다.

### 프록시 Agent

| 메서드 | 대상 요청 | 기본 프록시 |
| --- | --- | --- |
| `createHttpProxyAgent(server, options?)` | HTTP | HTTP, 18080 |
| `createHttpsProxyAgent(server, options?)` | HTTPS (CONNECT) | HTTP, 18080 |
| `createSocksProxyAgent(server, options?)` | HTTP/HTTPS | SOCKS5, 18081, 프록시에서 DNS 조회 |
| `createProxyAgents(server, options?)` | Axios용 Agent 쌍 | HTTP, 18080 |

`create*ProxyAgent()` 또는 `createProxyAgents()` 호출 후, 인스턴스의 읽기 전용
`proxyUrl` 속성에서 마지막으로 성공적으로 생성한 프록시 주소를 읽을 수 있습니다.
형식은 `scheme://username:password@host:port`이며, 인증 정보의 특수 문자는
퍼센트 인코딩됩니다. IPv6 주소는 대괄호로 감쌉니다. Agent 생성 전에는 `null`이고,
생성에 실패하면 이전 값을 유지합니다. 이 값에는 비밀번호가 포함됩니다.

```js
const mudfish = new Mudfish({ username: 'my-id', password: 'my-password' });
const agent = mudfish.createSocksProxyAgent({ hostname: 'node.example.com' });
const proxyUrl = mudfish.proxyUrl;
// socks5h://my-id:my-password@node.example.com:18081
agent.destroy();
```

Agent 생성은 동기 함수이며 네트워크 접속은 실제 요청 시에 이루어집니다.
`server`에는 조회한 서버 객체 또는 `{ hostname }` / `{ ip }`를 전달합니다.
호스트 이름이 있으면 우선 사용합니다.

옵션은 `{ protocol, port, agentOptions }`입니다. `agentOptions`는 해당
`http-proxy-agent`, `https-proxy-agent`, `socks-proxy-agent` 생성자에 그대로 전달합니다.

- HTTP 계열은 `protocol: 'http'`(기본) 또는 `'https'`를 지원합니다.
  `'https'`는 **프록시까지의 연결**을 TLS로 암호화하며 기본 포트는 18082입니다.
  `createHttpsProxyAgent`라는 메서드 이름은 **요청 대상**이 HTTPS임을 뜻합니다.
- SOCKS는 `'socks5h'`(기본, 프록시에서 DNS 조회) 또는 `'socks5'`(로컬 DNS 조회)를 지원합니다.
- `createProxyAgents()`는 위 네 프로토콜을 모두 지원합니다.
- `port`로 기본 포트를 변경할 수 있습니다. 이 패키지는 공인 주소 접속을 기본으로 합니다.
- Node.js 내장 `fetch`에는 Node.js `Agent`를 전달할 수 없습니다.
  Node.js `http`/`https` 또는 Axios처럼 Agent를 지원하는 클라이언트를 사용하세요.

포트와 인증 방식은 미꾸라지 공식 [HTTP Proxy 문서](https://docs.mudfish.net/v3/ko/docs/mudfish-service/mudfish-proxy/http/)와
[SOCKS Proxy 문서](https://docs.mudfish.net/v3/ko/docs/mudfish-service/mudfish-proxy/socks-proxy/)를 따릅니다.

## 라이선스

이 패키지의 라이선스는 GNU Affero General Public License v3.0 또는 이후 버전
(`AGPL-3.0-or-later`)입니다. 전문은 [LICENSE](./LICENSE)를 참고하세요.
