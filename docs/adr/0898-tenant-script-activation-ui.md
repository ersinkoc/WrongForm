# ADR 0898 — Etkin betik sürümünü taslaktan ayır

Durum: Kabul edildi

## Bağlam

Betik yazarı güncel taslağı düzenlerken kuruluşun kullandığı sürümü tanımlayabilmeli ve gerektiğinde eski bir kaydı seçebilmelidir.

## Karar

Editör her iki sürümü gösterir. Ayrı onay işlemi son kaydı veya geçmişte açılan bir sürümü etkinleştirir. İşlem bekleyen kaynak düzenlemesini korur ve güncel ETag kullanır.

## Sonuçlar

Kaydedilmemiş değişiklikler etkinleştirme ile yayımlanamaz. İki editörün değişiklikleri API revizyon kuralıyla sıralanır.
