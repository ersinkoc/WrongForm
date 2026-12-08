# ADR 0836 — Yanıt anahtarı rotasyonunu arka planda sürdür

Durum: Kabul edildi

## Bağlam

Kuruluşun etkin veri anahtarı değiştiğinde eski yanıt zarfları sınırlı işlemlerle yeni sürüme aktarılabilir.

## Karar

PostgreSQL işi her saat eski şifreli zarfı bulunan kuruluşları sayfalayarak bulur. Platform sorgusu yalnız kuruluş kimliklerini seçer. Yeniden şifreleme ve denetim yazımı kuruluş işlemlerinde yürür. Bir turda kuruluş başına en fazla bin zarf ele alınır. Kilitli kayıtlar sonraki tura kalabilir. Hatalı kuruluş işlemi geri alınır ve işçi kalan kuruluşlara devam eder.

## Sonuçlar

İşçi etkinleştirilmiş bir sonraki anahtar sürümü varsa ilerler. İdempotent işlem tekrarı mevcut etkin sürümdeki zarfları yeniden yazmaz. Normal yanıt erişimi eski anahtarlarla çalışır.
