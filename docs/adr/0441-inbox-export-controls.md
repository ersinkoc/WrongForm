# ADR 0441 — Gelen kutusunda dışa aktarma

Durum: Kabul edildi

## Bağlam

Form yanıtlarını dışa aktaran kullanıcı, ekrandaki filtrenin veya seçtiği yanıtların hangi işe girdiğini görmek ister. Bir arka plan işi sayfa açıkken ya da sonradan tekrar gelindiğinde izlenebilir olmalıdır.

## Karar

Yanıtlar başlığındaki kontrol geçerli filtreyi, seçim çubuğundaki kontrol seçili yanıtları kullanır. Radix dialog etkin biçimleri, kapsamı ve ilgili dosya seçeneklerini gösterir. Varsayılan biçim elde varsa XLSX'tir. İsteğe bağlı kolon seçimi masadaki kolonlarla sınırlanabilir.

Aynı dialog kişinin çıktı geçmişini açar ve bekleyen işleri izler. İşlenen yanıt ve hazır dosyadaki satır ayrı gösterilir. İndirme anında kısa süreli bağlantı yenilenir ve tarayıcı dosya akışını alır. `?export=...` bağlantısı aynı formdaki ilgili işi açar.

## Sonuçlar

Kullanıcı sayfadan ayrılsa da iş geçmişini bulur. Bekleyen, hazır, süresi dolmuş ve başarısız işler aynı yerden anlaşılır.
