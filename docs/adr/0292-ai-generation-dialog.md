# ADR 0292 — Yeni form dialogunda AI önizlemesi

Durum: Kabul edildi

## Bağlam

Kullanıcı boş form, şablon, içe aktarma ve AI arasında aynı yerden seçim yapar. AI önerisini görmeden form oluşmamalı.

## Karar

Mevcut Yeni form dialogu, AI yetkisi olan kullanıcıya bir oluşturma kaynağı sunar. İstem, dil ve tek sayfa ya da adımlı mod seçilir. Hazırlık kapatılabilir. İstem, mod, dil veya çalışma alanı değiştiğinde önceki öneri onaylanamaz.

Tarayıcı akış olaylarını doğrular. Dialogun AI girişi, form düzenleyicisinin etkileşim kodunu yüklemez. Mevcut salt okunur önizleme alan eklentileriyle şemayı gösterir. Önizleme yükleme hatası aynı öneriyle yeniden denenebilir. Kullanıcı başlığı seçip Oluştur dediğinde normal form servisi çağrılır ve editör açılır.

## Sonuçlar

Kullanıcı üretim ile kayıt arasında formu inceler. Kullanılabilirlik, form ve alan eklentilerini yükleyen aynı arayüzle denetlenir.
