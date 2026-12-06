# ADR 0520 — Tasarlanmış belge şablonunun yayımlanması

Durum: Kabul edildi

## Bağlam

Tasarımcı, değiştirilen şablonu yeni sürüm olarak yayımlar. Önceden kuyruğa alınan işler ve belgeler kendi sürümlerine bağlıdır.

## Karar

Belge yönetim API'si tasarımları çalışma alanı kapsamıyla listeler. Oluşturma etkin yerleşim şemasını denetler ve ilk sürümü aynı işlemde yayımlar. Düzenleme güncel ETag ve kayıt kilidi gerektirir. Her başarılı düzenleme yeni sürüm açar. Kuruluş geneli tasarım için kuruluş düzeyinde belge yönetim yetkisi gerekir.

## Sonuçlar

Eşzamanlı düzenlemeler sürüm kaybına yol açmaz. Önceki sürümler kayıtlı belgelere ve işlere hizmet etmeye devam eder.
