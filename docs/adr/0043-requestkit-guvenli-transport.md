# 0043 — RequestKit güvenli transport gereksinimi

Durum: Kabul edildi

## Bağlam

P1-T12, DNS ile doğrulanan IP'nin bağlantıda kullanılmasını ve yönlendirmenin her adımının denetlenmesini gerektirir. Yayımlanmış `@oxog/requestkit@1.0.0`, doğrudan native `fetch` çağırır. Public istek seçenekleri transport ve yönlendirme kipini geçirmez.

## Karar

RequestKit'e istemciye özel bir transport enjeksiyonu ve `redirect` seçeneği eklenmesi istenir. Kabul yüzeyi, doğrulanan adrese bağlanırken orijinal HTTP host ve TLS kimliğini koruyan transportu, otomatik yönlendirme kapalı iken ara cevabı ve abort sinyalini taşımayı kapsar.

Yerel düzeltmede `RequestTransport` istemci varsayılanı veya istek seçeneği olarak atanır. Taşıma katmanı son URL'yi, `redirect` kipini ve iptal sinyalini aynı `Request` nesnesinde alır. Ara cevabı kabul eden durum doğrulamasıyla `responseType: 'raw'` gövdeyi tüketmeden cevabı döndürür.

## Sonuçlar

P1-T12, doğrulanmış transport API’sini içeren RequestKit `1.1.0` arşiviyle tamamlandı. Arşiv `ADR 0123` uyarınca kilitlendi.

Yerel düzeltme 471 kaynak testini geçti. Temiz kurulan arşiv Node 24 ve 26'da elle yönlendirme kipini gerçek HTTP bağlantısıyla doğruladı. Yerel TLS bağlantısında özgün Host, sertifika adı ve SNI korundu. ESM ve CommonJS girişleri NodeNext tip denetimini geçti.

Ayrı WrongForm çalışma kopyasında aday paket `ctx.net.fetch` cephesine bağlandı. Testler kurulum onayını, adres denetimini, yönlendirme ve boyut sınırını, zaman aşımını ve istek iptalini doğruladı. Yerel TLS bağlantısında özgün sertifika adı doğrulandı. Aday kopyada `pnpm verify` 1.239, `pnpm test:db` 44 testle geçti.

Yerel `1.1.0` adayı (`3e07994`) Node 22, 24 ve 26'da lint, tip ve kapsam denetimlerini 471 kaynak testiyle geçti. Temiz kurulmuş arşivde ana giriş ve React adaptörü ESM ve CommonJS için NodeNext ile derlendi. İki paket testi gerçek HTTP yanıtının durumunu, Location başlığını ve okunmamış gövdesini doğruladı. Aynı testler Node 18.20.8'de de geçti. Üç temiz derleme aynı arşivi üretti.

WrongForm adayındaki `8856788` bu arşivi kullanır. `pnpm verify --maxWorkers=2` 1.255, `pnpm test:db` 45 testle geçti. Temiz Docker kurulumunda Chromium ile ilk yönetici kurulumu, TOTP, e-posta daveti ve yeniden başlatma sonrası giriş doğrulandı. npm'de son sürüm `1.0.0` olarak doğrulandı.

Kaynak: [RequestKit](https://github.com/ersinkoc/RequestKit), npm 1.0.0 dağıtımı `dist/index.{d.ts,js}`.
