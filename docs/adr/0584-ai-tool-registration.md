# ADR 0584 — Tipli AI araç kaydı

Durum: Kabul edildi

## Bağlam

SDK, eklentinin AI araç katkısı tanımlamasına izin verir. Konak, bu katkının şema ve çalışma sözleşmesini araçlar modele sunulmadan önce doğrulamalı.

## Karar

Manifestte `aiTools` bulunan eklenti kurulum sırasında araç kaydeder. Araç adı, açıklaması ve benzersiz özellik listesi denetlenir. Giriş şeması Vld şeması, çalıştırıcı işlev olmalıdır.

Araç adı eklenti kimliğiyle nitelendirilir. Kuruluş kataloğu diğer katkı türleriyle aynı etkin eklenti ve yeniden yükleme kurallarını kullanır.

## Sonuçlar

Builder sohbeti araç çalıştırma aşamasında geçerli bir tenant kataloğu okuyabilir. Kayıt ek ağ, veri veya iş yetkisi vermez.
