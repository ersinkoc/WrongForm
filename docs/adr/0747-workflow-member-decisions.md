# ADR 0747 — Üye görevleri ve eşzamanlı kararlar

Durum: Kabul edildi

## Bağlam

Bir akış, üyelere ve ortak rollere görev verir. Aynı adıma ait iki kişi eşzamanlı karar verebilir.

## Karar

Karar işlemi önce kuruluş kapsamındaki çalıştırmayı, sonra görevi kilitler. Kaynak yanıta okuma izni ve görev sahipliği güncel üyelikle doğrulanır. Eklenti, aynı token'ın karar kayıtlarını ve etkin eklenti kurulumunu açık bağlantıdan okur. Her üye aynı token için bir kez karar verebilir. Son karar bir kez kalıcı girdi oluşturur. İptal ve tamamlanmış token görevleri yeni karar kabul etmez.

İlk etkinleştirme üye ve rol hedefli, alan düzenleme veya SLA gerektirmeyen görevleri kapsar. Düzenleme, dış onay, düzeltme ve SLA özellikleri kendi görevlerinde bağlanır.

## Sonuçlar

İlk karar, tümü ve nisap gerçek görev durumlarıyla hesaplanır. Eksik atama çalıştırmayı açıklanabilir bir hata ile kapatır.
