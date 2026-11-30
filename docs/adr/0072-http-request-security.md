# 0072 — HTTP istek bağlamı ve güvenlik politikası

Durum: Kabul edildi

## Bağlam

HTTP, kimlik doğrulayıcılarına güvenilir bağlantı bilgisi verir. Rota yanıtları ve hata yanıtları aynı tarayıcı güvenlik politikasına tabidir.

## Karar

İstemci IP'si, TCP eşi ve yapılandırılan IPv4/IPv6 proxy ağı üzerinden çözülür. Kernel kapsamı anonim başlar. Rota, doğrulanan cookie oturumunun iki CSRF değerini oturuma bağlı beklenen değerle eşleştirdikten sonra doğrulanmış bağlamda çalışır. CSP nonce'u istek başına üretilir. HSTS kararı yapılandırılan public URL'yi kullanır.

## Sonuçlar

Sağlık ve statik rotalar kimlik sağlayıcısını çağırmaz. Ortak modül import map'i ve uygulama script'leri bir HTML yanıtında aynı nonce'u kullanabilir. Oturum deposu ve tenant izinlerinin çözümü kimlik ve tenancy görevlerinde bağlanır.
