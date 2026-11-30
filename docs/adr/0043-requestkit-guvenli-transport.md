# 0043 — RequestKit güvenli transport gereksinimi

Durum: Önerildi

## Bağlam

P1-T12, DNS ile doğrulanan IP'nin bağlantıda kullanılmasını ve yönlendirmenin her adımının denetlenmesini gerektirir. Yayımlanmış `@oxog/requestkit@1.0.0`, doğrudan native `fetch` çağırır. Public istek seçenekleri transport ve yönlendirme kipini geçirmez.

## Karar

RequestKit'e istemciye özel bir transport enjeksiyonu ve `redirect` seçeneği eklenmesi istenir. Kabul yüzeyi, doğrulanan adrese bağlanırken orijinal HTTP host ve TLS kimliğini koruyan transportu, otomatik yönlendirme kapalı iken ara cevabı ve abort sinyalini taşımayı kapsar.

## Sonuçlar

P1-T12 bu API yayımlanana kadar açık kalır. Ağ cephesi eksik transportla açılmaz.

Kaynak: [RequestKit](https://github.com/ersinkoc/RequestKit), npm 1.0.0 dağıtımı `dist/index.{d.ts,js}`.
