import test from "node:test";
import assert from "node:assert/strict";
import {
  createPageReader,
  createSourceLinkChecker,
  isFakeIpAddress,
  detectLocalFakeIpFamilies,
  isAllowedResolvedAddresses,
  pinnedResolvedAddress,
  pinnedLookup,
} from "../../src/server/search.js";

const NOW = 1794729600000;
const HTML = "<html><body><p>这是一段足够长的公开正文，用于验证 Fake-IP TUN 通道放行后仍能正常抽取。</p></body></html>";

const fakeInterfaces = (...addresses) => () => ({
  utun0: addresses.map((address) => ({ address, family: address.includes(":") ? "IPv6" : "IPv4", internal: false })),
});

function fakePage({ status = 200, html = HTML, location = null } = {}) {
  const bytes = Buffer.from(html, "utf8");
  const headers = { "content-type": "text/html; charset=utf-8" };
  if (location) headers.location = location;
  const body = {
    [Symbol.asyncIterator]() {
      let offset = 0;
      return {
        async next() {
          if (offset >= bytes.length) return { done: true, value: undefined };
          const chunk = bytes.subarray(offset, offset + 16 * 1024);
          offset += 16 * 1024;
          return { done: false, value: chunk };
        },
        async return() { return { done: true, value: undefined }; },
      };
    },
    cancel: async () => {},
  };
  return { status, headers: { get: (key) => headers[String(key).toLowerCase()] ?? null }, body };
}

test("isFakeIpAddress 只认 198.18.0.0/15 与 2001:2::/48", () => {
  for (const address of ["198.18.0.1", "198.19.255.254", "2001:2::1", "2001:0002:0000::1", "2001:2:0:1::5"]) {
    assert.equal(isFakeIpAddress(address), true, address);
  }
  for (const address of [
    "198.51.100.1", "127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.1.1",
    "::1", "fc00::1", "2001:db8::1", "198.20.0.1", "2001:2:1::1", "::ffff:198.18.0.1", "not-an-ip", "",
  ]) {
    assert.equal(isFakeIpAddress(address), false, address);
  }
});

test("detectLocalFakeIpFamilies 只看非 internal 网卡，按地址族分别判断", () => {
  assert.deepEqual(detectLocalFakeIpFamilies(() => ({})), { ipv4: false, ipv6: false });
  assert.deepEqual(detectLocalFakeIpFamilies(() => ({ lo0: [{ address: "198.18.0.1", internal: true }] })), { ipv4: false, ipv6: false }, "internal 网卡不算");
  assert.deepEqual(detectLocalFakeIpFamilies(() => ({ en0: [{ address: "192.168.1.2", internal: false }] })), { ipv4: false, ipv6: false });
  assert.deepEqual(detectLocalFakeIpFamilies(fakeInterfaces("198.18.0.1")), { ipv4: true, ipv6: false });
  assert.deepEqual(detectLocalFakeIpFamilies(fakeInterfaces("2001:2::1")), { ipv4: false, ipv6: true });
  assert.deepEqual(detectLocalFakeIpFamilies(fakeInterfaces("198.18.0.1", "2001:2::1")), { ipv4: true, ipv6: true });
});

test("isAllowedResolvedAddresses：默认公网通道 + Fake-IP 专用通道的双重条件", () => {
  const v4Only = fakeInterfaces("198.18.0.1");
  const v6Only = fakeInterfaces("2001:2::1");
  const both = fakeInterfaces("198.18.0.1", "2001:2::1");
  const none = () => ({});
  const allow = (addresses, networkInterfacesImpl) => isAllowedResolvedAddresses(addresses, { networkInterfacesImpl });

  assert.equal(allow([{ address: "93.184.216.34", family: 4 }], none), true, "公网地址走默认通道，不需要虚拟网卡");
  assert.equal(allow([{ address: "198.18.0.1", family: 4 }], none), false, "无虚拟网卡拒绝 Fake-IP");
  assert.equal(allow([{ address: "198.18.0.1", family: 4 }], v4Only), true);
  assert.equal(allow([{ address: "198.18.0.1", family: 4 }, { address: "198.19.255.254", family: 4 }], v4Only), true);
  assert.equal(allow([{ address: "198.18.0.1", family: 4 }, { address: "127.0.0.1", family: 4 }], v4Only), false, "不允许混入回环地址");
  assert.equal(allow([{ address: "198.18.0.1", family: 4 }, { address: "93.184.216.34", family: 4 }], v4Only), false, "不允许公网与 Fake-IP 混合");
  assert.equal(allow([{ address: "198.51.100.1", family: 4 }], both), false, "198.51.100.0/24 不是 Fake-IP");
  assert.equal(allow([{ address: "2001:2::1", family: 6 }], v4Only), false, "IPv4-only 虚拟网卡不放行 IPv6 Fake-IP");
  assert.equal(allow([{ address: "2001:2::1", family: 6 }], v6Only), true);
  // 双栈 DNS 会同时返回 IPv4/IPv6 Fake-IP；只有 IPv4 虚拟网卡时固定连接 IPv4 地址即可放行
  assert.equal(allow([{ address: "198.18.0.1", family: 4 }, { address: "2001:2::1", family: 6 }], v4Only), true);
  assert.equal(allow([{ address: "198.18.0.1", family: 4 }, { address: "2001:2::1", family: 6 }], both), true);
  assert.equal(allow([], v4Only), false, "空解析结果拒绝");
  for (const address of ["127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.1.1", "100.64.0.1", "::1", "fc00::1", "fe80::1"]) {
    assert.equal(allow([{ address }], both), false, address + " 继续拦截");
  }
});

test("pinnedLookup 固定返回已校验地址，不查系统 DNS", () => {
  const lookup = pinnedLookup({ address: "198.18.0.1", family: 4 });
  let single = null;
  lookup("example.org", { all: false }, (error, address, family) => { single = { error, address, family }; });
  assert.deepEqual(single, { error: null, address: "198.18.0.1", family: 4 });
  let all = null;
  lookup("example.org", { all: true }, (error, addresses) => { all = { error, addresses }; });
  assert.deepEqual(all, { error: null, addresses: [{ address: "198.18.0.1", family: 4 }] });
});

test("pinnedResolvedAddress：双栈 Fake-IP 只选本机有同族虚拟网卡的地址；无可用族返回 null", () => {
  const v4Only = fakeInterfaces("198.18.0.1");
  const v6Only = fakeInterfaces("2001:2::1");
  const dual = [{ address: "198.18.0.1", family: 4 }, { address: "2001:2::1", family: 6 }];
  assert.deepEqual(pinnedResolvedAddress(dual, { networkInterfacesImpl: v4Only }), { address: "198.18.0.1", family: 4 });
  assert.deepEqual(pinnedResolvedAddress(dual, { networkInterfacesImpl: v6Only }), { address: "2001:2::1", family: 6 });
  assert.equal(pinnedResolvedAddress([{ address: "2001:2::1", family: 6 }], { networkInterfacesImpl: v4Only }), null);
  assert.equal(pinnedResolvedAddress([{ address: "198.18.0.1", family: 4 }, { address: "127.0.0.1", family: 4 }], { networkInterfacesImpl: v4Only }), null);
  const publicAddresses = [{ address: "93.184.216.34", family: 4 }];
  assert.deepEqual(pinnedResolvedAddress(publicAddresses, { networkInterfacesImpl: () => ({}) }), publicAddresses[0], "公网通道仍固定第一个地址");
});

test("createPageReader：全 Fake-IP 且本机有同族虚拟网卡时放行并读取正文", async () => {
  const calls = [];
  const reader = createPageReader({
    lookupImpl: async () => [{ address: "198.18.0.1", family: 4 }],
    networkInterfacesImpl: fakeInterfaces("198.18.0.1"),
    now: () => NOW,
    limits: { timeoutMs: 200 },
    fetchImpl: async (url, init) => { calls.push({ url, init }); return fakePage(); },
  });
  const out = await reader.read("https://example.org/academic");
  assert.equal(out.ok, true);
  assert.equal(out.reason, null);
  assert.ok(out.paragraphs.length > 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.org/academic");
  assert.equal(calls[0].init.headers.cookie, undefined, "不带 cookie");

  const ipv6Reader = createPageReader({
    lookupImpl: async () => [{ address: "2001:2::1", family: 6 }],
    networkInterfacesImpl: fakeInterfaces("2001:2::1"),
    now: () => NOW,
    limits: { timeoutMs: 200 },
    fetchImpl: async () => fakePage(),
  });
  assert.equal((await ipv6Reader.read("https://example.org/v6")).ok, true, "IPv6 Fake-IP 有同族虚拟网卡时同样放行");
});

test("createSourceLinkChecker：全 Fake-IP 且本机有同族虚拟网卡时放行", async () => {
  const checker = createSourceLinkChecker({
    lookupImpl: async () => [{ address: "198.18.0.1", family: 4 }],
    networkInterfacesImpl: fakeInterfaces("198.18.0.1"),
    fetchImpl: async () => ({ status: 200, headers: { get: () => null } }),
  });
  const out = await checker.check("https://example.org/article");
  assert.equal(out.state, "reachable");
  assert.equal(out.http_status, 200);
});

test("无虚拟网卡、混合地址、IPv4-only 虚拟网卡放行 IPv6：两个出口都拒绝且不发请求", async () => {
  const cases = [
    { name: "无虚拟网卡", addresses: [{ address: "198.18.0.1", family: 4 }], interfaces: fakeInterfaces() },
    { name: "混合回环", addresses: [{ address: "198.18.0.1", family: 4 }, { address: "127.0.0.1", family: 4 }], interfaces: fakeInterfaces("198.18.0.1") },
    { name: "IPv4-only 放行 IPv6", addresses: [{ address: "2001:2::1", family: 6 }], interfaces: fakeInterfaces("198.18.0.1") },
  ];
  for (const [index, item] of cases.entries()) {
    let readerFetches = 0;
    const reader = createPageReader({
      lookupImpl: async () => item.addresses,
      networkInterfacesImpl: item.interfaces,
      now: () => NOW,
      limits: { timeoutMs: 200 },
      fetchImpl: async () => { readerFetches += 1; return fakePage(); },
    });
    const readOut = await reader.read("https://example.org/case-" + index);
    assert.equal(readOut.reason, "blocked", item.name + "（page reader）");
    assert.equal(readerFetches, 0, item.name + "：page reader 一个请求都不发");

    let checkerFetches = 0;
    const checker = createSourceLinkChecker({
      lookupImpl: async () => item.addresses,
      networkInterfacesImpl: item.interfaces,
      fetchImpl: async () => { checkerFetches += 1; return { status: 200, headers: { get: () => null } }; },
    });
    const checkOut = await checker.check("https://example.org/case-" + index);
    assert.equal(checkOut.state, "blocked", item.name + "（source link checker）");
    assert.equal(checkerFetches, 0, item.name + "：source link checker 一个请求都不发");
  }
});

test("302 重定向到 127.0.0.1 / 192.168.1.1：每一跳重新解析校验后拒绝", async () => {
  for (const target of ["http://127.0.0.1/private", "http://192.168.1.1/private"]) {
    const internalHost = new URL(target).hostname;

    const readerLookups = [];
    let readerFetches = 0;
    const reader = createPageReader({
      lookupImpl: async (host) => {
        readerLookups.push(host);
        return host === "example.org" ? [{ address: "198.18.0.1", family: 4 }] : [{ address: internalHost, family: 4 }];
      },
      networkInterfacesImpl: fakeInterfaces("198.18.0.1"),
      now: () => NOW,
      limits: { timeoutMs: 200 },
      fetchImpl: async () => { readerFetches += 1; return fakePage({ status: 302, location: target }); },
    });
    const readOut = await reader.read("https://example.org/start-" + internalHost);
    assert.equal(readOut.reason, "blocked", target);
    assert.equal(readerFetches, 1, target + "：只发第一跳，不请求内网目标");
    assert.deepEqual(readerLookups, ["example.org", internalHost], target + "：重定向后的主机重新解析");

    const checkerLookups = [];
    let checkerFetches = 0;
    const checker = createSourceLinkChecker({
      lookupImpl: async (host) => {
        checkerLookups.push(host);
        return host === "example.org" ? [{ address: "198.18.0.1", family: 4 }] : [{ address: internalHost, family: 4 }];
      },
      networkInterfacesImpl: fakeInterfaces("198.18.0.1"),
      fetchImpl: async () => {
        checkerFetches += 1;
        return { status: 302, headers: { get: (key) => (key === "location" ? target : null) } };
      },
    });
    const checkOut = await checker.check("https://example.org/check-" + internalHost);
    assert.equal(checkOut.state, "blocked", target);
    assert.equal(checkerFetches, 1, target + "：source link checker 只发第一跳");
    assert.deepEqual(checkerLookups, ["example.org", internalHost], target + "：source link checker 重定向后重新解析");
  }
});
