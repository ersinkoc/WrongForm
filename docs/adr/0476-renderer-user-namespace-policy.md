# ADR 0476 — PDF konteynerinin kullanıcı ad alanı politikası

Durum: Önerildi

## Bağlam

Yerel Docker politikası, paketlenmiş Chromium'un sandbox başlatmak için gereken kullanıcı ad alanı işlemini reddediyor. Sistem Chrome'u yerel sandbox profiliyle sentetik PDF üretebiliyor. [Playwright Docker kılavuzu](https://playwright.dev/docs/docker).

## Karar

Onay verilirse provada yalnız renderer konteyneri için, kurulu Docker'ın varsayılan seccomp politikasından türetilmiş dar bir profil denenir. İzinler yalnız gereken kullanıcı ad alanı işlemlerine uygulanır. Prova, Chromium sandbox'ı açık, ayrıcalıksız kullanıcı, boş capability kümesi, salt okunur kök ve özel ağ kullanır.

## Sonuçlar

Profil değişikliği için insan onayı gerekiyor. Çıkış kanıtı, sağlıklı Compose başlangıcını, iki adet 50 eşzamanlı PDF koşusunu ve rasterizasyonu kapsar. Uygun mevcut bir Docker ortamı aynı provayı çalıştırabilir.
