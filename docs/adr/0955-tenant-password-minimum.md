# ADR 0955 — Kuruluşun yeni parola uzunluğu

Durum: Kabul edildi

## Bağlam

Kuruluş güvenlik ilkesi yerel parola yenilemesinde uygulanır. Yetkili bir yöneticinin mevcut asgari uzunluğu okuyup değiştirebilmesi gerekir.

## Karar

Ayrı GET ve PUT işlemleri kuruluşun asgari uzunluğunu 1–1.024 Unicode kod noktası aralığında yönetir. Çağrı `tenant:manage` iznini ve kuruluş ağ kuralını uygular. Değişiklik güncel kuruluş revizyonuyla kaydedilir ve kuruluş denetimine girer. Diğer güvenlik alanları aynı kayıt üzerinden korunur.

## Sonuçlar

Yeni değer bundan sonraki yerel parola yenilemelerinde uygulanır. Mevcut giriş bilgileri ve oturumlar çalışmaya devam eder.
