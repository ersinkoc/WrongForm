# ADR 0537 — Tasarımcıda etkin PDF öğesi kataloğu

Durum: Kabul edildi

## Bağlam

Tasarımcı, eklentinin kayıtlı belge öğelerini kuruluş ve form bağlamındaki izinle listelemeli.

## Karar

Form kapsamındaki PDF öğesi kataloğu, yalnız etkin eklentilerin tam kayıt adını, etiketini, simgesini ve nesne biçimindeki varsayılan özelliklerini gönderir. Formu okuma ve belge tasarımını yönetme izni aranır. Sunucu render işlevi veya doğrulama nesnesi tarayıcıya aktarılmaz.

## Sonuçlar

Tasarımcı mevcut izinler ve etkin eklentilerle doğru seçenekleri sunabilir. Kayıt defterinde bulunmayan öğeler yeni tasarım listesine girmez.
