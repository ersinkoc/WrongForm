# ADR 0819 — Yönetim yanıt düzenleyicisinde şifreli saklama

Durum: Kabul edildi

## Bağlam

Yetkili bir düzenleme şifreli yanıttaki mevcut değerleri doğrulama için kullanır. Düzenleme işlemi hassas değerleri açık saklama bölümüne yazmamalıdır.

## Karar

Yönetim değer düzenleyicisi, çalışma alanındaki hassas okuma iznini doğrulamadan şifreli bölümü açmaz. Başarılı açma denetim izi üretir. Doğrulanan değişiklik özgün yayın şemasına göre ayrılır ve etkin kuruluş anahtarıyla aynı yazma işleminde kapatılır.

Korumalı saklama desteği olmayan bir değer yazımı şifreli satırı değiştiremez. Metadata güncellemesi mevcut açık ve şifreli değer bölümlerini korur.

## Sonuçlar

Korumalı satırlar yönetimden düzenlenebilir. Yeni yanıtlar ve diğer düzenleyiciler kendi geçiş görevlerinde etkinleştirilir.
