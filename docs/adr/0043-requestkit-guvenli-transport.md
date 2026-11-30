# 0043 — RequestKit güvenli transport gereksinimi

Durum: Önerildi

## Bağlam

P1-T12, DNS ile doğrulanan IP'nin bağlantıda kullanılmasını ve yönlendirmenin her adımının denetlenmesini gerektirir. Yayımlanmış `@oxog/requestkit@1.0.0`, doğrudan native `fetch` çağırır. Public istek seçenekleri transport ve yönlendirme kipini geçirmez.

## Karar

RequestKit'e istemciye özel bir transport enjeksiyonu ve `redirect` seçeneği eklenmesi istenir. Kabul yüzeyi, doğrulanan adrese bağlanırken orijinal HTTP host ve TLS kimliğini koruyan transportu, otomatik yönlendirme kapalı iken ara cevabı ve abort sinyalini taşımayı kapsar.

Yerel düzeltmede `RequestTransport` istemci varsayılanı veya istek seçeneği olarak atanır. Taşıma katmanı son URL'yi, `redirect` kipini ve iptal sinyalini aynı `Request` nesnesinde alır. Ara cevabı kabul eden durum doğrulamasıyla `responseType: 'raw'` gövdeyi tüketmeden cevabı döndürür.

## Sonuçlar

P1-T12 bu API yayımlanana kadar açık kalır. Ağ cephesi eksik transportla açılmaz.

Yerel düzeltme 471 kaynak testini geçti. Temiz kurulan arşiv Node 24 ve 26'da elle yönlendirme kipini gerçek HTTP bağlantısıyla doğruladı. Yerel TLS bağlantısında özgün Host, sertifika adı ve SNI korundu. ESM ve CommonJS girişleri NodeNext tip denetimini geçti.

Ayrı WrongForm çalışma kopyasında aday paket `ctx.net.fetch` cephesine bağlandı. Testler kurulum onayını, adres denetimini, yönlendirme ve boyut sınırını, zaman aşımını ve istek iptalini doğruladı. Yerel TLS bağlantısında özgün sertifika adı doğrulandı. Aday kopyada `pnpm verify` 1.239, `pnpm test:db` 44 testle geçti.

Kaynak: [RequestKit](https://github.com/ersinkoc/RequestKit), npm 1.0.0 dağıtımı `dist/index.{d.ts,js}`.
