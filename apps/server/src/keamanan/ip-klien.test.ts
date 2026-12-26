import { describe, expect, it } from "vitest";
import { dariLoopback, ipKlien, kunciLajuIp, permintaanLokal } from "./ip-klien.js";

describe("dariLoopback", () => {
  it("mengenali alamat loopback", () => {
    expect(dariLoopback("127.0.0.1")).toBe(true);
    expect(dariLoopback("127.5.6.7")).toBe(true);
    expect(dariLoopback("::1")).toBe(true);
    expect(dariLoopback("::ffff:127.0.0.1")).toBe(true);
  });
  it("menolak alamat lain dan masukan kosong", () => {
    expect(dariLoopback("192.168.1.5")).toBe(false);
    expect(dariLoopback("8.8.8.8")).toBe(false);
    expect(dariLoopback("2001:db8::1")).toBe(false);
    expect(dariLoopback("::ffff:10.0.0.1")).toBe(false);
    expect(dariLoopback("127.evil.com")).toBe(false);
    expect(dariLoopback("")).toBe(false);
    expect(dariLoopback(undefined)).toBe(false);
  });
});

describe("ipKlien", () => {
  it("memakai CF-Connecting-IP bila soket dari loopback", () => {
    for (const soket of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(ipKlien(soket, { "cf-connecting-ip": "203.0.113.9" }, "cloudflare")).toBe("203.0.113.9");
    }
  });
  it("mengabaikan header bila soket bukan loopback (anti pemalsuan)", () => {
    expect(ipKlien("192.168.1.20", { "cf-connecting-ip": "203.0.113.9" }, "cloudflare")).toBe("192.168.1.20");
  });
  it("mengabaikan header bila berupa array", () => {
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": ["1.2.3.4", "5.6.7.8"] }, "cloudflare")).toBe("127.0.0.1");
  });
  it("mengabaikan header yang bukan IP", () => {
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "bukan-ip" }, "cloudflare")).toBe("127.0.0.1");
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "" }, "cloudflare")).toBe("127.0.0.1");
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "999.1.1.1" }, "cloudflare")).toBe("127.0.0.1");
  });
  it("mengabaikan header berisi daftar 'ip1, ip2'", () => {
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "1.2.3.4, 5.6.7.8" }, "cloudflare")).toBe("127.0.0.1");
  });
  it("tanpa header memakai alamat soket", () => {
    expect(ipKlien("127.0.0.1", {}, "cloudflare")).toBe("127.0.0.1");
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": undefined }, "cloudflare")).toBe("127.0.0.1");
  });
  it("soket kosong atau tidak ada menjadi 'tidak-diketahui'", () => {
    expect(ipKlien(undefined, {}, "cloudflare")).toBe("tidak-diketahui");
    expect(ipKlien("", {}, "cloudflare")).toBe("tidak-diketahui");
    expect(ipKlien(undefined, { "cf-connecting-ip": "1.2.3.4" }, "cloudflare")).toBe("tidak-diketahui");
  });
  it("::ffff:a.b.c.d pada soket menjadi IPv4", () => {
    expect(ipKlien("::ffff:192.168.1.20", {}, "cloudflare")).toBe("192.168.1.20");
  });
  it("header berisi ::ffff:a.b.c.d menjadi IPv4, dan IPv6 diberi huruf kecil", () => {
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "::ffff:1.2.3.4" }, "cloudflare")).toBe("1.2.3.4");
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "2001:DB8::A" }, "cloudflare")).toBe("2001:db8::a");
  });
  it("spasi di sekitar header dibuang", () => {
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "  1.2.3.4 " }, "cloudflare")).toBe("1.2.3.4");
  });
});

describe("kunciLajuIp", () => {
  it("IPv4 dipakai apa adanya", () => {
    expect(kunciLajuIp("203.0.113.9")).toBe("203.0.113.9");
  });
  it("::ffff:a.b.c.d menjadi IPv4", () => {
    expect(kunciLajuIp("::ffff:203.0.113.9")).toBe("203.0.113.9");
  });
  it("IPv6 memakai kunci /64", () => {
    expect(kunciLajuIp("2001:db8:1:2:3:4:5:6")).toBe("2001:0db8:0001:0002::/64");
  });
  it("bentuk ringkas dan penuh memberi kunci yang sama", () => {
    expect(kunciLajuIp("2001:db8::1")).toBe(kunciLajuIp("2001:0db8:0000:0000:0000:0000:0000:0001"));
    expect(kunciLajuIp("2001:db8::1")).toBe("2001:0db8:0000:0000::/64");
  });
  it("alamat berbeda dalam blok /64 yang sama memberi kunci sama; blok lain berbeda", () => {
    expect(kunciLajuIp("2001:db8:0:1::aaaa")).toBe(kunciLajuIp("2001:db8:0:1:ffff::1"));
    expect(kunciLajuIp("2001:db8:0:1::1")).not.toBe(kunciLajuIp("2001:db8:0:2::1"));
  });
  it("huruf besar dan kecil memberi kunci sama", () => {
    expect(kunciLajuIp("2001:DB8::1")).toBe(kunciLajuIp("2001:db8::1"));
  });
  it("'::' dan '::1' tidak error", () => {
    expect(kunciLajuIp("::1")).toBe("0000:0000:0000:0000::/64");
    expect(kunciLajuIp("::")).toBe("0000:0000:0000:0000::/64");
  });
});

describe("permintaanLokal", () => {
  it("soket loopback tanpa header CF-Connecting-IP dianggap lokal", () => {
    for (const soket of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(permintaanLokal(soket, {})).toBe(true);
    }
  });

  it("soket loopback dengan header CF-Connecting-IP (lewat tunnel) bukan lokal", () => {
    expect(permintaanLokal("127.0.0.1", { "cf-connecting-ip": "203.0.113.9" })).toBe(false);
  });

  it("header yang ada tetapi kosong atau rusak tetap membuat permintaan bukan lokal", () => {
    expect(permintaanLokal("127.0.0.1", { "cf-connecting-ip": "" })).toBe(false);
    expect(permintaanLokal("127.0.0.1", { "cf-connecting-ip": "bukan-ip" })).toBe(false);
  });

  it("soket non-loopback bukan lokal, dengan atau tanpa header", () => {
    expect(permintaanLokal("192.168.1.5", {})).toBe(false);
    expect(permintaanLokal("8.8.8.8", { "cf-connecting-ip": "127.0.0.1" })).toBe(false);
    expect(permintaanLokal("::ffff:10.0.0.1", {})).toBe(false);
  });

  it("alamat soket tidak diketahui bukan lokal", () => {
    expect(permintaanLokal(undefined, {})).toBe(false);
    expect(permintaanLokal("", {})).toBe(false);
  });

  it("header lain tidak memengaruhi", () => {
    expect(permintaanLokal("127.0.0.1", { "user-agent": "curl", "x-real-ip": "8.8.8.8" })).toBe(true);
  });
});

describe("ipKlien di balik Tailscale (Serve/Funnel)", () => {
  it("memakai X-Forwarded-For bila soket dari loopback", () => {
    expect(ipKlien("127.0.0.1", { "x-forwarded-for": "203.0.113.9" }, "tailscale")).toBe("203.0.113.9");
  });
  // Tailscale meneruskan header ini apa adanya, jadi nilainya pilihan klien.
  it("mengabaikan CF-Connecting-IP", () => {
    const h = { "x-forwarded-for": "203.0.113.9", "cf-connecting-ip": "198.51.100.1" };
    expect(ipKlien("127.0.0.1", h, "tailscale")).toBe("203.0.113.9");
    expect(ipKlien("127.0.0.1", { "cf-connecting-ip": "198.51.100.1" }, "tailscale")).toBe("127.0.0.1");
  });
  it("mode cloudflare mengabaikan X-Forwarded-For", () => {
    expect(ipKlien("127.0.0.1", { "x-forwarded-for": "203.0.113.9" }, "cloudflare")).toBe("127.0.0.1");
  });
  it("mengabaikan header dari soket bukan loopback, dan daftar alamat", () => {
    expect(ipKlien("192.168.1.20", { "x-forwarded-for": "203.0.113.9" }, "tailscale")).toBe("192.168.1.20");
    expect(ipKlien("127.0.0.1", { "x-forwarded-for": "1.2.3.4, 5.6.7.8" }, "tailscale")).toBe("127.0.0.1");
  });
});

describe("permintaanLokal: penanda proxy apa pun berarti bukan dosen di mesin server", () => {
  it.each(["cf-connecting-ip", "x-forwarded-for", "tailscale-funnel-request"])("%s", (nama) => {
    expect(permintaanLokal("127.0.0.1", { [nama]: "?1" })).toBe(false);
  });
});

describe("ipKlien mode tailscale: header rusak dan bentuk alamat", () => {
  it.each<[string, string | string[]]>([
    ["array", ["1.2.3.4", "5.6.7.8"]],
    ["kosong", ""],
    ["bukan IP", "bukan-ip"],
    ["dengan port", "203.0.113.9:443"],
  ])("X-Forwarded-For %s diabaikan", (_nama, nilai) => {
    expect(ipKlien("127.0.0.1", { "x-forwarded-for": nilai }, "tailscale")).toBe("127.0.0.1");
  });
  it("soket ::1, IPv6 huruf besar, dan ::ffff: dirapikan", () => {
    expect(ipKlien("::1", { "x-forwarded-for": "2001:DB8::A" }, "tailscale")).toBe("2001:db8::a");
    expect(ipKlien("::ffff:127.0.0.1", { "x-forwarded-for": "::ffff:1.2.3.4" }, "tailscale")).toBe("1.2.3.4");
  });
});

// PROXY_MODE lupa diisi di PC: header Cloudflare di permintaan Funnel pasti kiriman klien.
describe("ipKlien: mode cloudflare di balik Funnel", () => {
  it("mengabaikan CF-Connecting-IP bila ada penanda Funnel", () => {
    const h = { "cf-connecting-ip": "198.51.100.1", "tailscale-funnel-request": "?1" };
    expect(ipKlien("127.0.0.1", h, "cloudflare")).toBe("127.0.0.1");
  });
});
