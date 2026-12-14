(function (ES) {
  class SignaturePad {
    constructor(canvas, placeholderEl, hiddenInput) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.placeholder = placeholderEl;
      this.hiddenInput = hiddenInput;
      this.drawing = false;
      this.hasDrawn = false;
      this.init();
    }

    init() {
      this.ctx.lineWidth = 2.2;
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.strokeStyle = '#0f172a';

      const getPos = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return {
          x: ((clientX - rect.left) / rect.width) * this.canvas.width,
          y: ((clientY - rect.top) / rect.height) * this.canvas.height
        };
      };

      const start = (e) => {
        e.preventDefault();
        this.drawing = true;
        const pos = getPos(e);
        this.ctx.beginPath();
        this.ctx.moveTo(pos.x, pos.y);
      };

      const move = (e) => {
        if (!this.drawing) return;
        e.preventDefault();
        const pos = getPos(e);
        this.ctx.lineTo(pos.x, pos.y);
        this.ctx.stroke();
        this.hasDrawn = true;
        this.placeholder.classList.add('hidden');
      };

      const stop = () => {
        if (!this.drawing) return;
        this.drawing = false;
        if (this.hasDrawn) {
          this.hiddenInput.value = this.canvas.toDataURL('image/png');
        }
      };

      this.canvas.addEventListener('mousedown', start);
      this.canvas.addEventListener('mousemove', move);
      window.addEventListener('mouseup', stop);

      this.canvas.addEventListener('touchstart', start, { passive: false });
      this.canvas.addEventListener('touchmove', move, { passive: false });
      this.canvas.addEventListener('touchend', stop);
    }

    clear() {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.hasDrawn = false;
      this.hiddenInput.value = '';
      this.placeholder.textContent = 'Sign here, upload image, or take photo (optional)';
      this.placeholder.classList.remove('hidden');
    }

    markManual() {
      this.clear();
      this.hiddenInput.value = 'Manual Sign';
      this.placeholder.textContent = 'Marked as: Manual Sign (Physical Register)';
      this.placeholder.classList.remove('hidden');
    }

    loadFromFile(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
          this.ctx.fillStyle = '#ffffff';
          this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

          const scale = Math.min(this.canvas.width / img.width, this.canvas.height / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          const x = (this.canvas.width - drawW) / 2;
          const y = (this.canvas.height - drawH) / 2;

          this.ctx.drawImage(img, x, y, drawW, drawH);
          this.hasDrawn = true;
          this.placeholder.classList.add('hidden');
          // Compress as JPEG so it stays lightweight in IndexedDB & Google Drive
          this.hiddenInput.value = this.canvas.toDataURL('image/jpeg', 0.8);
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }

    loadFromVideo(videoEl) {
      if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return;
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.ctx.fillStyle = '#ffffff';
      this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      const scale = Math.min(this.canvas.width / videoEl.videoWidth, this.canvas.height / videoEl.videoHeight);
      const drawW = videoEl.videoWidth * scale;
      const drawH = videoEl.videoHeight * scale;
      const x = (this.canvas.width - drawW) / 2;
      const y = (this.canvas.height - drawH) / 2;

      this.ctx.drawImage(videoEl, x, y, drawW, drawH);
      this.hasDrawn = true;
      this.placeholder.classList.add('hidden');
      this.hiddenInput.value = this.canvas.toDataURL('image/jpeg', 0.82);
    }

    load(value) {
      this.clear();
      if (!value) return;
      if (value.startsWith('data:image')) {
        const img = new Image();
        img.onload = () => {
          this.ctx.drawImage(img, 0, 0, this.canvas.width, this.canvas.height);
          this.hasDrawn = true;
          this.placeholder.classList.add('hidden');
          this.hiddenInput.value = value;
        };
        img.src = value;
      } else {
        this.hiddenInput.value = value;
        this.placeholder.textContent = `Signature: ${value}`;
        this.placeholder.classList.remove('hidden');
      }
    }
  }

  ES.SignaturePad = SignaturePad;
})(window.ESevai = window.ESevai || {});
