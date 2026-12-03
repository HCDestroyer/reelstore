//! The small amount of OpenGL the player needs: draw one textured quad (a layer) with an opacity, a translation and a zoom, and
//! textures / render targets to put libmpv's frames and decoded pictures in. Everything goes through `glow`, the same
//! binding egui uses, on the context eframe created.
use super::transition::Xform;
use eframe::egui_glow::ShaderVersion;
use eframe::glow;
use eframe::glow::HasContext;

pub struct Quad {
    program: glow::Program,
    vao: glow::VertexArray,
    u_tex: Option<glow::UniformLocation>,
    u_opacity: Option<glow::UniformLocation>,
    u_scale: Option<glow::UniformLocation>,
    u_offset: Option<glow::UniformLocation>,
    u_flip: Option<glow::UniformLocation>,
}

fn sources(version: ShaderVersion) -> Result<(String, String), String> {
    let head = version.version_declaration();
    let (vertex_in, fragment_precision) = match version {
        ShaderVersion::Gl140 => ("", ""),
        ShaderVersion::Es300 => ("", "precision mediump float;\n"),
        other => return Err(format!("this OpenGL ({other:?}) is too old: the player needs OpenGL 3.1 or OpenGL ES 3")),
    };
    let vertex = format!(
        "{head}{vertex_in}
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform float u_flip;
out vec2 v_uv;
void main() {{
    vec2 p = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
    v_uv = vec2(p.x, mix(1.0 - p.y, p.y, u_flip));
    gl_Position = vec4((p * 2.0 - 1.0) * u_scale + u_offset, 0.0, 1.0);
}}
"
    );
    let fragment = format!(
        "{head}{fragment_precision}
uniform sampler2D u_tex;
uniform float u_opacity;
in vec2 v_uv;
out vec4 o_color;
void main() {{
    o_color = vec4(texture(u_tex, v_uv).rgb, u_opacity);
}}
"
    );
    Ok((vertex, fragment))
}

impl Quad {
    pub fn new(gl: &glow::Context) -> Result<Self, String> {
        let (vertex, fragment) = sources(ShaderVersion::get(gl))?;
        unsafe {
            let program = gl.create_program()?;
            let mut shaders = Vec::new();
            for (kind, source) in [(glow::VERTEX_SHADER, vertex), (glow::FRAGMENT_SHADER, fragment)] {
                let shader = gl.create_shader(kind)?;
                gl.shader_source(shader, &source);
                gl.compile_shader(shader);
                if !gl.get_shader_compile_status(shader) {
                    return Err(format!("shader: {}", gl.get_shader_info_log(shader)));
                }
                gl.attach_shader(program, shader);
                shaders.push(shader);
            }
            gl.link_program(program);
            if !gl.get_program_link_status(program) {
                return Err(format!("program: {}", gl.get_program_info_log(program)));
            }
            for shader in shaders {
                gl.detach_shader(program, shader);
                gl.delete_shader(shader);
            }
            let vao = gl.create_vertex_array()?;
            Ok(Self {
                u_tex: gl.get_uniform_location(program, "u_tex"),
                u_opacity: gl.get_uniform_location(program, "u_opacity"),
                u_scale: gl.get_uniform_location(program, "u_scale"),
                u_offset: gl.get_uniform_location(program, "u_offset"),
                u_flip: gl.get_uniform_location(program, "u_flip"),
                program,
                vao,
            })
        }
    }

    /// Draws `texture` over the whole viewport. `contain` is the part of the viewport the picture covers (1,1 = all of it), so a
    /// picture keeps its shape with black bars; `x` is how the transition moves and fades it.
    ///
    /// `flip`: the texture is upside down (what libmpv renders into a framebuffer).
    pub fn draw(&self, gl: &glow::Context, texture: glow::Texture, contain: (f32, f32), flip: bool, x: Xform) {
        unsafe {
            gl.use_program(Some(self.program));
            gl.bind_vertex_array(Some(self.vao));
            gl.active_texture(glow::TEXTURE0);
            gl.bind_texture(glow::TEXTURE_2D, Some(texture));
            gl.uniform_1_i32(self.u_tex.as_ref(), 0);
            gl.uniform_1_f32(self.u_opacity.as_ref(), x.opacity);
            gl.uniform_1_f32(self.u_flip.as_ref(), if flip { 1.0 } else { 0.0 });
            gl.uniform_2_f32(self.u_scale.as_ref(), contain.0 * x.scale, contain.1 * x.scale);
            // Translations are fractions of the screen; clip space is 2 units wide, and y points up while the screen's y points down.
            gl.uniform_2_f32(self.u_offset.as_ref(), x.tx * 2.0, -x.ty * 2.0);
            gl.enable(glow::BLEND);
            gl.blend_func_separate(glow::SRC_ALPHA, glow::ONE_MINUS_SRC_ALPHA, glow::ONE, glow::ONE_MINUS_SRC_ALPHA);
            gl.draw_arrays(glow::TRIANGLE_STRIP, 0, 4);
            gl.disable(glow::BLEND);
            gl.bind_vertex_array(None);
            gl.use_program(None);
        }
    }
}

/// A picture on the GPU (RGBA, top row first).
pub fn upload_rgba(gl: &glow::Context, width: u32, height: u32, rgba: &[u8]) -> Result<glow::Texture, String> {
    unsafe {
        let texture = gl.create_texture()?;
        gl.bind_texture(glow::TEXTURE_2D, Some(texture));
        gl.pixel_store_i32(glow::UNPACK_ALIGNMENT, 1);
        gl.tex_image_2d(glow::TEXTURE_2D, 0, glow::RGBA8 as i32, width as i32, height as i32, 0, glow::RGBA, glow::UNSIGNED_BYTE, glow::PixelUnpackData::Slice(Some(rgba)));
        for (name, value) in [(glow::TEXTURE_MIN_FILTER, glow::LINEAR), (glow::TEXTURE_MAG_FILTER, glow::LINEAR), (glow::TEXTURE_WRAP_S, glow::CLAMP_TO_EDGE), (glow::TEXTURE_WRAP_T, glow::CLAMP_TO_EDGE)] {
            gl.tex_parameter_i32(glow::TEXTURE_2D, name, value as i32);
        }
        gl.bind_texture(glow::TEXTURE_2D, None);
        Ok(texture)
    }
}

/// A framebuffer with a texture to draw libmpv's frames into.
pub struct Target {
    pub fbo: glow::Framebuffer,
    pub texture: glow::Texture,
    pub width: i32,
    pub height: i32,
}

impl Target {
    pub fn new(gl: &glow::Context, width: i32, height: i32) -> Result<Self, String> {
        unsafe {
            let texture = gl.create_texture()?;
            gl.bind_texture(glow::TEXTURE_2D, Some(texture));
            gl.tex_image_2d(glow::TEXTURE_2D, 0, glow::RGBA8 as i32, width, height, 0, glow::RGBA, glow::UNSIGNED_BYTE, glow::PixelUnpackData::Slice(None));
            for (name, value) in [(glow::TEXTURE_MIN_FILTER, glow::LINEAR), (glow::TEXTURE_MAG_FILTER, glow::LINEAR), (glow::TEXTURE_WRAP_S, glow::CLAMP_TO_EDGE), (glow::TEXTURE_WRAP_T, glow::CLAMP_TO_EDGE)] {
                gl.tex_parameter_i32(glow::TEXTURE_2D, name, value as i32);
            }
            let fbo = gl.create_framebuffer()?;
            gl.bind_framebuffer(glow::FRAMEBUFFER, Some(fbo));
            gl.framebuffer_texture_2d(glow::FRAMEBUFFER, glow::COLOR_ATTACHMENT0, glow::TEXTURE_2D, Some(texture), 0);
            let status = gl.check_framebuffer_status(glow::FRAMEBUFFER);
            gl.bind_framebuffer(glow::FRAMEBUFFER, None);
            gl.bind_texture(glow::TEXTURE_2D, None);
            if status != glow::FRAMEBUFFER_COMPLETE {
                return Err(format!("the render target is incomplete (0x{status:x})"));
            }
            Ok(Self { fbo, texture, width, height })
        }
    }

    pub fn delete(self, gl: &glow::Context) {
        unsafe {
            gl.delete_framebuffer(self.fbo);
            gl.delete_texture(self.texture);
        }
    }
}

/// What a picture of `width` x `height` covers of a viewport of `vw` x `vh` when it is shown whole (never cropped).
pub fn contain(width: f32, height: f32, vw: f32, vh: f32) -> (f32, f32) {
    if width <= 0.0 || height <= 0.0 || vw <= 0.0 || vh <= 0.0 {
        return (1.0, 1.0);
    }
    let (picture, view) = (width / height, vw / vh);
    if picture > view {
        (1.0, view / picture)
    } else {
        (picture / view, 1.0)
    }
}

#[cfg(test)]
mod tests {
    use super::contain;

    #[test]
    fn a_picture_is_never_cropped() {
        assert_eq!(contain(1920.0, 1080.0, 1920.0, 1080.0), (1.0, 1.0));
        // A wide picture on a tall screen: full width, bars above and below.
        let (x, y) = contain(1600.0, 900.0, 1080.0, 1920.0);
        assert_eq!(x, 1.0);
        assert!((y - (1080.0 / 1920.0) / (1600.0 / 900.0)).abs() < 1e-5);
        // A tall picture on a wide screen: full height, bars at the sides.
        let (x, y) = contain(900.0, 1600.0, 1920.0, 1080.0);
        assert_eq!(y, 1.0);
        assert!(x < 1.0);
        assert_eq!(contain(0.0, 0.0, 10.0, 10.0), (1.0, 1.0));
    }
}
