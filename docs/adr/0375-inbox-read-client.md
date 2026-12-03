# ADR 0375 — Gelen kutusunun form içinden açılması

Durum: Kabul edildi

## Bağlam

Yanıtlar formun yönetim sayfasından açılır. Yalnız yanıt okuma yetkisine sahip kişi de form başlığını ve yanıt bağlamını görmelidir.

## Karar

Liste ve ayrıntı sözleşmeleri ortak şema paketinden okunur. SDK tenant başlığını, JSON filtre seçimini ve imleci taşır. Liste form başlığını ve geçerli yayının durum seçeneklerini içerir. Ek içeriği var olan özel bağlantı ucundan alınır.

Arayüz masaüstünde sanal tabloyu, mobilde yanıt kartlarını kullanır. Detay çekmecesi gönderildiği yayının değerlerini, ekleri ve zaman çizelgesini gösterir. Yayın eklentileri erişilebildiğinde değerler salt okunur renderer içinde açılır. Sürüm eklentisi erişilemediğinde kaydedilmiş değerler yayın sırası ve alan adlarıyla okunabilir. Yönetim kabuğunun hesap düğmesi görünür hesap adı ve e-postayla adlandırılır.

## Sonuçlar

Formdan yanıt okuma ayrı bir giriş gerektirmez. SDK ile sunucu aynı şema sınırlarını paylaşır.
