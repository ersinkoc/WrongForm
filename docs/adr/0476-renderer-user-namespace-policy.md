# ADR 0476 — PDF konteynerinin kullanıcı ad alanı politikası

Durum: Geçici konteyner provası için kabul edildi.

## Bağlam

Yerel Docker politikası, paketlenmiş Chromium'un sandbox başlatmak için gereken kullanıcı ad alanı işlemini reddediyor. Sistem Chrome'u yerel sandbox profiliyle sentetik PDF üretebiliyor. [Playwright Docker kılavuzu](https://playwright.dev/docs/docker).

## Karar

Provada yalnız geçici renderer konteyneri için, kurulu Docker'ın varsayılan seccomp politikasından türetilmiş dar bir profil denenir. İzinler Chromium'un gereken ad alanı işlemlerini ve oluşturduğu ad alanı içindeki kök dizin yalıtımını kapsar. Prova, Chromium sandbox'ı açık, ayrıcalıksız kullanıcı, boş capability kümesi, salt okunur kök ve özel ağ kullanır.

## Sonuçlar

Onay tek kullanımlık prova ortamını kapsar. Çıkış kanıtı, sağlıklı Compose başlangıcını, iki adet 50 eşzamanlı PDF koşusunu ve rasterizasyonu kapsar. Uygun mevcut bir Docker ortamı aynı provayı çalıştırabilir.

Operatör, onayladığı yerel profilin yolunu `WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE` ile yalnız prova komutuna verebilir. Profil bir geçici Compose dosyasıyla renderer hizmetine uygulanır.

Docker 29.10 amd64 provasında 101 PDF ve bir PNG üretildi. Zirve bellek 245 MiB ölçüldü. Chromium çıktı sürecinde iç içe PID ad alanları, iki seccomp filtresi ve sıfır etkin capability doğrulandı.
