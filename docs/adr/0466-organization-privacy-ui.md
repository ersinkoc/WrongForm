# ADR 0466 — Kişisel veri taleplerini kuruluş ayarlarında yönet

Durum: Kabul edildi

## Bağlam

Kuruluşun gizlilik yetkilisi bir talebi kaydetmeli, erişim paketinin hazırlığını takip etmeli ve dosyayı panelden indirebilmelidir.

## Karar

Kuruluş kapsamındaki `gdpr:manage` izni Gizlilik menüsünü ve sayfayı açar. Yeni talep Radix iletişim kutusunda tür ve e-posta ile kaydedilir. Geçmişte referans, tarih, tür ve durum gösterilir. Görünür sayfada işlenen paketler otomatik güncellenir. Tamamlanan erişim paketi güncel kısa bağlantıyla tarayıcıya indirilir. Silme talebi inceleme kaydı olarak gösterilir.

## Sonuçlar

Talep adresi geçmişe ve gezinti URL’sine girmez. Gönderim hatasında form girdileri yeniden deneme için korunur. İzin kaybında sayfa yönlendirmesi ve API kendi yetkilerini uygular.
