# ADR 1282 — Paketlenmiş tarayıcı akışlarını doğrula

Durum: Kabul edildi

## Bağlam

İzomorfik testler üç tarayıcı motorunu, paket kontrolü Chromium'daki yönetim ve katılımcı akışlarını doğruluyor. Kuruluş seçimi, editör ve katılımcı arayüzü aynı paket üzerinde farklı motorlarla da çalışmalıdır.

## Karar

Geçici HTTPS Compose kurulumunda standart üye parola ve kuruluş onayıyla girer. Tarayıcı uygulamanın Secure oturum çerezini alır. Üye form listesinde iframe bulunmadığını gözler, eklenti alanı ekler ve yeniden açınca kaydedilmiş alanı görür. Yayımlanmış Türkçe form, masaüstü ve 390 piksel genişlikte e-posta doğrulaması, taslaktan devam, dosya yükleme ve gönderimi kapsar. İki veri konumunda gerçek tarayıcı sürümleri ve sonuçları rapora yazılır.

## Sonuçlar

Paket kontrolü Linux üzerinde Chrome, Edge, Playwright Firefox ve WebKit çalıştırır. Sürümlerin tam tarayıcı kapsama tablosunda yerel Safari, iOS Safari ve önceki sürümler için ayrıca kanıt gerekir.
