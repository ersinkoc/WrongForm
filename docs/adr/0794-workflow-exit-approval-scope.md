# ADR 0794 — Satın alma senaryosunun onay kapsamı

Durum: Kabul edildi

## Bağlam

Faz 6 çıkış senaryosunda paralel onay ve dış e-posta yer alır. Veri seti ataması [ADR 0773](0773-workflow-dynamic-member-assignments.md) uyarınca etkin kuruluş üyesini çözer. Dış görev [ADR 0779](0779-external-approval-email.md) uyarınca yayımlamada açıkça belirlenen adrese bağlıdır.

## Karar

- Satın alma eşiği aşıldığında veri setindeki etkin üye ve yayımlanmış dış adres ayrı dallarda onay verir. Üye düzeltme isteyebilir ve düzeltme geldiğinde yeniden karar verir.
- Sekiz iş saati ile eskalasyon sanal zamanlı PostgreSQL sınamasında doğrulanır. Chromium senaryosu üretim paketinde e-posta doğrulaması, düzeltme, özel PDF ve takip adımlarından geçer.
- Üye e-postası oturumlu görev sayfasını açar. Üyeye oturumsuz tek kullanımlık bağlantı seçeneği ayrı bir güvenlik kararıdır ve P6-T06f kapsamında kurulum sahibi onayı bekler.

## Sonuçlar

Çıkış senaryosu dış onay ile veri setinden kuruluş içi yönlendirmeyi mevcut yetki sınırında birlikte çalıştırır.
